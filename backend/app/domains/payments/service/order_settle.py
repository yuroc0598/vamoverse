from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import text as textmod
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.text import fill
from app.domains.bookings.repo import paid as paid_repo
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.marked import marked_cents
from app.domains.bookings.service.orders import booking_order_balance_url, lock_booking_order, mark_booking_order_sent
from app.domains.bookings.service.paid import mark_paid_externally
from app.domains.events.service.checkout import registration_order_balance_url
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.perms import require_perms
from app.domains.events.service.registration_payments import settle_outside
from app.domains.events.service.registration_records import get_registration
from app.domains.events.service.sent import lock_owed, mark_registration_order_sent
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.repo import claim_checks as claim_repo
from app.domains.payments.repo.order_commands import (
    BOOKING_CLAIM_SQL,
    BOOKING_SNAPSHOT_AMOUNTS_SQL,
    FIRST_ORDER_EVENT_SQL,
    ORDER_EVENTS_SQL,
    ORDER_REGISTRATIONS_LOCK_SQL,
    REGISTRATION_CLAIM_SQL,
    REGISTRATION_SNAPSHOT_AMOUNTS_SQL,
    SNAPSHOT_LOCK_SQL,
)
from app.domains.payments.service.claim_answers import answered_before, lock_reported, same_answer_given
from app.domains.payments.service.claim_checks import answer_order_claims
from app.domains.payments.service.core import cancel_open_checkouts, close_checkouts, expire_checkouts
from app.domains.payments.service.order_payment_snapshot import order_payment_snapshot
from app.domains.payments.service.orders import get_order, order_items, order_summary, players_text
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.schedule.service.sessions import require_session
from app.shared.format import format_money
from app.shared.names import each_person
from app.shared.types import SentMethod
from app.shared.wording import CLAIMS_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.payments.types import ClaimedPayment, OrderCheckout, OrderPage, OrderRow, OutsideMethod


async def _require_payer(db: Db, actor: Actor, order_id: str) -> OrderRow:
    order = await get_order(db, order_id)
    if not order or order["payerUserId"] != actor["userId"]:
        raise fail.not_found("Booking")
    return order


async def _check_ledger_snapshot(t: Db, order: OrderRow, ids: list[str], expected: str | None) -> None:
    if expected is None:
        return
    if order["kind"] == "event":
        await t.query(SNAPSHOT_LOCK_SQL, [ids])
    amounts = await t.query(BOOKING_SNAPSHOT_AMOUNTS_SQL, [ids]) if order["kind"] == "booking" else await t.query(REGISTRATION_SNAPSHOT_AMOUNTS_SQL, [ids])
    current = order_payment_snapshot(order["id"], sum(row["cents"] for row in amounts), [row["id"] for row in amounts])
    if current != expected:
        raise fail.conflict("This order changed. Refresh Money and check the new total before confirming.", {"reason": "order_payment_changed"})


async def _lock_registration_order(t: Db, order_id: str) -> None:
    events = await t.query(ORDER_EVENTS_SQL, [order_id])
    for row in events:
        await get_event_row(t, row["eventId"], for_update=True)
    await t.query(ORDER_REGISTRATIONS_LOCK_SQL, [order_id])


async def order_page(db: Db, order: OrderRow) -> OrderPage:
    items = await order_items(db, order)
    first = items[0]
    return {
        "order": await order_summary(db, order["id"]),
        "manageUrl": booking_path(first["id"]) if order["kind"] == "booking" else registration_path(first["id"]),
    }


def _claimed(player_id: str | None, name: str, cents: int, method: str | None) -> ClaimedPayment:
    return {"playerId": player_id, "name": name, "cents": cents, "method": method}


async def _tell_got_it(t: Db, order: OrderRow, claimed: list[ClaimedPayment], title: str, coach: str, link: str) -> None:
    methods = list(dict.fromkeys(c["method"] for c in claimed if c["method"] and c["method"] != "card"))
    if not claimed or not methods:
        return
    total = sum(c["cents"] for c in claimed)
    coach_word = textmod.split_words(coach)
    coach_first = coach_word[0] if coach_word else coach
    await enqueue(
        t,
        {
            "userId": order["payerUserId"],
            "kind": "payment.received",
            "title": f"Payment received: {title}",
            "link": link,
            "dedupeKey": f"order.got:{order['id']}:{clock.ms(clock.now())}",
            "body": fill(
                CLAIMS_COPY["gotIt"],
                coach=coach_first,
                amount=format_money(total),
                method=" and ".join(PAY_METHOD_LABELS[m] for m in methods),
                what=f"{players_text(each_person((c['playerId'], c['name']) for c in claimed))}’s {title}",
            ),
        },
    )


async def require_order_manager(db: Db, actor: Actor, order_id: str) -> OrderRow:
    order = await get_order(db, order_id)
    if not order:
        raise fail.not_found("Booking")
    if order["kind"] == "booking":
        if actor.get("providerId") != order["providerId"]:
            raise fail.not_found("Booking")
    else:
        first = await maybe_one(db, FIRST_ORDER_EVENT_SQL, [order_id])
        if not first:
            raise fail.not_found("Sign-up")
        await require_perms(db, actor, first["eventId"], "canManageMoney")
    return order


async def mark_order_sent(db: Db, actor: Actor, order_id: str, method: SentMethod) -> OrderPage:
    return await settle_order_sent(db, await _require_payer(db, actor, order_id), method)


async def pay_order_by_card(db: Db, actor: Actor, order_id: str) -> OrderCheckout:
    order = await _require_payer(db, actor, order_id)
    return {"checkoutUrl": await booking_order_balance_url(db, order) if order["kind"] == "booking" else await registration_order_balance_url(db, order["id"])}


async def settle_order_sent(db: Db, order: OrderRow, method: SentMethod) -> OrderPage:
    async def run(t: Db) -> None:
        if order["kind"] == "booking":
            await mark_booking_order_sent(t, order, method)
        else:
            await mark_registration_order_sent(t, order["id"], method)
        await freeze_payment_purpose(t, order_id=order["id"])

    async with tx() as t:
        await run(t)
    await close_checkouts(db, {"orderId": order["id"]})
    return await order_page(db, order)


async def _booking_owed(t: Db, booking_id: str) -> Mapping[str, Any]:
    row = await maybe_one(t, paid_repo.MARK_EXTERN_OWED, [booking_id])
    assert row is not None
    return row


async def _reg_open(t: Db, registration_id: str) -> int:
    reg = (await lock_owed(t, registration_id))["reg"]
    return reg["balanceDueCents"] if reg["balanceDueCents"] is not None else max(0, reg["priceCents"] - reg["paidCents"] - reg["paidExternalCents"])


def _refuse_if_seen_changed(seen_cents: int, total: int) -> None:
    if seen_cents != total:
        raise fail.conflict(f"The amount changed to {format_money(total)}.", {"reason": "amount_changed", "amountCents": total})


async def settle_order_paid(
    db: Db, order: OrderRow, method: OutsideMethod | None, ledger_snapshot: str | None, seen_cents: int | None = None, shown: list[str] | None = None
) -> OrderPage:
    async def run(t: Db) -> list[str]:
        pages: list[str] = []
        claimed: list[ClaimedPayment] = []
        recorded: list[tuple[str, int]] = []
        if await t.query(claim_repo.ASKED_BEFORE, [order["providerId"], order["id"], None]):
            await answer_order_claims(t, order["providerId"], order["id"], True, method, seen_cents=seen_cents, shown=shown)
            return await cancel_open_checkouts(t, {"orderId": order["id"]})
        if order["kind"] == "booking":
            bookings = (await lock_booking_order(t, order["id"], all_sessions=ledger_snapshot is not None))["bookings"]
            owing = [
                b
                for b in bookings
                if b["paymentStatus"] in ("due", "failed", "charging") and b["status"] in ("confirmed", "attended", "late_cancelled", "no_show")
            ]
            await _check_ledger_snapshot(t, order, [b["id"] for b in owing], ledger_snapshot)
            if not owing:
                if await same_answer_given(t, order["providerId"], method, seen_cents, order_id=order["id"]):
                    return pages
                raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
            owed_rows = [await _booking_owed(t, b["id"]) for b in owing]
            if seen_cents is not None:
                _refuse_if_seen_changed(seen_cents, sum(row["cents"] for row in owed_rows))
            for b, row in zip(owing, owed_rows, strict=True):
                claim = await maybe_one(t, BOOKING_CLAIM_SQL, [b["id"]])
                pages.extend(await cancel_open_checkouts(t, {"bookingId": b["id"]}))
                _booking, receipt_id = await mark_paid_externally(t, order["providerId"], b["id"], method, True, len(owing) == 1, row["cents"])
                if receipt_id:
                    recorded.append((receipt_id, marked_cents(row)))
                if claim and receipt_id:
                    claimed.append(_claimed(b["playerId"], b["playerName"], marked_cents(row), method or claim["method"]))
            session = await require_session(t, owing[0]["sessionId"])
            await _tell_got_it(t, order, claimed, session["title"], session["providerName"], booking_path(owing[0]["id"]))
            if len(owing) > 1 and recorded:
                from app.domains.bookings.service import booking_updates_bills as bill_lines

                sessions = [dict(await require_session(t, b["sessionId"])) for b in owing]
                await bill_lines.post_bill_received_update(t, owing, sessions, sum(cents for _, cents in recorded), recorded[0][0])
        else:
            if ledger_snapshot is not None:
                await _lock_registration_order(t, order["id"])
            items = [i for i in await order_items(t, order) if i["status"] in ("confirmed", "late_cancelled") and i["paymentStatus"] in ("due", "failed")]
            await _check_ledger_snapshot(t, order, [i["id"] for i in items], ledger_snapshot)
            if not items:
                if await same_answer_given(t, order["providerId"], method, seen_cents, order_id=order["id"]):
                    return pages
                raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
            owed_each = [await _reg_open(t, i["id"]) for i in items]
            if seen_cents is not None:
                _refuse_if_seen_changed(seen_cents, sum(owed_each))
            for i, open_cents in zip(items, owed_each, strict=True):
                claim = await maybe_one(t, REGISTRATION_CLAIM_SQL, [i["id"]])
                pages.extend(await cancel_open_checkouts(t, {"registrationId": i["id"]}))
                receipt_id = await settle_outside(t, i["id"], "paid", method, True, open_cents)
                if receipt_id:
                    recorded.append((receipt_id, open_cents))
                if claim and receipt_id:
                    claimed.append(_claimed(i["playerId"], i["playerName"], open_cents, method or claim["method"]))
            reg = await get_registration(t, items[0]["id"])
            assert reg is not None
            event = await get_event_row(t, reg["eventId"])
            assert event is not None
            await _tell_got_it(t, order, claimed, event["title"], event["creatorName"], registration_path(reg["id"]))
            if recorded:
                from app.domains.events.service import camp_money_lines as camp_lines

                regs = [r for r in [await get_registration(t, i["id"]) for i in items] if r is not None]
                total = sum(cents for _, cents in recorded)
                await camp_lines.post_received_line(t, event, regs, order["payerUserId"], total, items[0]["id"], recorded[0][0])
        return pages

    async with tx() as t:
        await lock_reported(t, order["providerId"], order_id=order["id"])
        pages = None if await answered_before(t, order["providerId"], shown) else await run(t)
    if pages is not None:
        await expire_checkouts(pages)
        await close_checkouts(db, {"orderId": order["id"]})
    return await order_page(db, order)
