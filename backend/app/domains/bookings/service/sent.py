from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import sent as repo
from app.domains.bookings.service.booking_updates import post_payment_sent_update, post_refund_update, post_weekly_payment_sent
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.owed import get_owed
from app.domains.bookings.service.pending_checkout import refuse_while_checkout_pending
from app.domains.bookings.service.records import lock_booking, lock_own_booking
from app.domains.bookings.service.series_span import dates_list_text
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import check_sent_method, get_payee, how_to_pay, pay_note, pay_note_many, sent_text
from app.domains.payments.service.orders import create_order, find_order
from app.domains.payments.service.refunds_due import mark_refund_sent, refund_sent_text
from app.domains.students.service.blocks import either_blocked
from app.shared.events_format import short_time
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from collections.abc import Mapping

    from app.domains.accounts.types import Actor, Player
    from app.domains.bookings.types import Booking, OrderOwed, OwedBooking, ReportedClaim
    from app.domains.payments.types import ClaimColumns, HowToPay
    from app.domains.schedule.types import SessionView
    from app.shared.types import PayMethod, SentMethod


async def booking_how_to_pay(db: Db, booking: Mapping[str, Any], owed: OwedBooking | None, together: OrderOwed | None = None) -> HowToPay | None:
    if owed is None:
        return None
    names = together["names"] if together else [booking["playerName"]]
    dates = together["dates"] if together else [owed["startsAt"]]
    days = [format_date_time(d, owed["timezone"], {"weekday": None, "hour": None, "minute": None}) for d in dates]
    return how_to_pay(
        {
            "payee": await get_payee(db, owed["providerId"]),
            "accepted": owed["acceptedMethods"],
            "chosen": booking["payMethod"],
            "amountCents": owed["amountCents"],
            "note": pay_note_many(owed["sessionTitle"], days, [first_name(n) for n in names]),
            "claim": owed,
        }
    )


NO_CLAIM: ClaimColumns = {"sentMethod": None, "sentAt": None, "sentCents": None, "sentBackCents": 0, "notReceivedAt": None}


async def may_see_payee(db: Db, actor: Actor | None, provider_id: str, provider_user_id: str) -> bool:
    if actor is None:
        return False
    if actor.get("providerId") == provider_id:
        return False
    return not await either_blocked(db, actor.get("userId"), provider_user_id)


async def can_book_now(db: Db, session: SessionView, players: Sequence[Player], mine_statuses: Sequence[str]) -> bool:
    if session.get("status") != "scheduled" or session.get("offeringStatus") != "active":
        return False
    if clock.ms(session["startsAt"]) <= clock.ms(clock.business_now()):
        return False
    if not any(s in ("offered", "invited") for s in mine_statuses):
        taken = (await db.query(repo.SEATS_TAKEN, [session["id"]]))[0]["n"]
        if taken >= session["capacity"]:
            return False
    return any(check_eligibility(session, player).get("ok") for player in players)


async def prebooking_how_to_pay(
    db: Db, provider_id: str, accepted: list[PayMethod], amount_cents: int, note: str, chosen: str | None = None
) -> HowToPay | None:
    if "venmo" not in accepted and "zelle" not in accepted:
        return None
    return how_to_pay(
        {"payee": await get_payee(db, provider_id), "accepted": accepted, "chosen": chosen, "amountCents": amount_cents, "note": note, "claim": NO_CLAIM}
    )


async def detail_how_to_pay(
    db: Db, booking: Booking, session: SessionView, access: str, owed_now: OwedBooking | None, together: OrderOwed | None, viewer_user_id: str
) -> HowToPay | None:
    if access == "provider":
        return None
    if owed_now is not None:
        return await booking_how_to_pay(db, booking, owed_now, together)
    if booking.get("status") not in ("offered", "invited"):
        return None
    if await either_blocked(db, viewer_user_id, session.get("providerUserId")):
        return None
    return await prebooking_how_to_pay(
        db,
        booking.get("providerId", ""),
        session.get("methods", []),
        booking.get("priceCents", 0),
        pay_note(session.get("title", ""), session.get("startsAt"), session.get("timezone", ""), booking.get("playerName", "")),
        booking.get("payMethod"),
    )


async def mark_booking_sent(t: Db, booking_id: str, method: SentMethod, seen_cents: int | None = None) -> None:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    order_id = booking.get("orderId")
    members = [m["id"] for m in await t.query(repo.ORDER_MEMBERS, [order_id])] if order_id else [booking_id]
    owed = await get_owed(t, booking_id)
    if owed is None:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if owed["sentAt"]:
        return
    if seen_cents is not None and seen_cents != owed["amountCents"]:
        raise fail.conflict(f"The amount changed to {format_money(owed['amountCents'])}.", {"reason": "amount_changed", "amountCents": owed["amountCents"]})
    await refuse_while_checkout_pending(t, {"bookingIds": members, "orderId": booking.get("orderId")})
    payee = await get_payee(t, owed["providerId"])
    check_sent_method(payee, owed["acceptedMethods"], method)
    rows = await t.query(repo.MARK_SENT, [booking_id, method, owed["amountCents"]])
    sent_at = rows[0]["sentAt"]
    day = format_date_time(owed["startsAt"], owed["timezone"], {"hour": None, "minute": None})
    [same_date] = await t.query(repo.SIBLING_SESSION_COUNT_SQL, [owed["sessionId"]])
    if same_date["n"] > 1:
        day += f" at {short_time(owed['startsAt'], owed['timezone'])}"
    await enqueue(
        t,
        {
            "userId": payee["userId"],
            "kind": "payment.sent",
            "title": sent_text(owed["playerName"], owed["amountCents"], method),
            "body": f"{owed['sessionTitle']}, {day}. Check your {PAY_METHOD_LABELS[method]} and mark it paid.",
            "link": f"/sessions/{owed['sessionId']}",
            "dedupeKey": f"payment.sent:{booking_id}:{clock.ms(sent_at)}",
        },
    )
    await post_payment_sent_update(
        t,
        booking,
        {
            "id": owed["sessionId"],
            "providerId": owed["providerId"],
            "providerName": owed["providerName"],
            "kind": owed["sessionKind"],
            "title": owed["sessionTitle"],
            "startsAt": owed["startsAt"],
            "timezone": owed["timezone"],
        },
        owed["amountCents"],
        method,
        clock.ms(sent_at),
    )


async def claim_direct_bookings(t: Db, bookings: list[Booking], method: str | None, seen_total: int | None, sent: bool) -> ReportedClaim | None:
    if method not in ("venmo", "zelle"):
        return None
    if not any(b.get("status") == "confirmed" for b in bookings):
        return None
    due = [(bid, cents) for bid, cents, _ in await _due_claims(t, bookings)]
    total = sum(c for _, c in due)
    if seen_total is not None and seen_total != total:
        raise fail.conflict(f"The amount changed to {format_money(total)}.", {"reason": "amount_changed", "amountCents": total})
    if not sent:
        return None
    for bid, _ in due:
        await mark_booking_sent(t, bid, method)
    return {"totalCents": total, "method": method} if due else None


async def _due_claims(t: Db, bookings: list[Booking]) -> list[tuple[str, int, OwedBooking]]:
    out = []
    for b in bookings:
        if b.get("status") != "confirmed":
            continue
        owed = await get_owed(t, b["id"])
        if owed is not None and owed["paymentStatus"] == "due" and not owed["sentAt"]:
            out.append((b["id"], owed["amountCents"], owed))
    return out


async def claim_weekly_direct(
    t: Db,
    bookings: list[Booking],
    sessions: Mapping[str, Mapping[str, Any]],
    method: str,
    seen_total: int | None,
    payer_user_id: str,
    provider_id: str,
    request_id: str,
) -> ReportedClaim | None:
    due = await _due_claims(t, bookings)
    total = sum(c for _, c, _ in due)
    if not any(b.get("status") == "confirmed" for b in bookings):
        return None
    if seen_total is not None and seen_total != total:
        raise fail.conflict(f"The amount changed to {format_money(total)}.", {"reason": "amount_changed", "amountCents": total})
    by_player: dict[str, list[tuple[str, int, OwedBooking]]] = {}
    owners = {b["id"]: b.get("playerId") or "" for b in bookings}
    for bid, cents, owed in due:
        by_player.setdefault(owners.get(bid, ""), []).append((bid, cents, owed))
    for player_id, claims in by_player.items():
        if len(claims) == 1:
            await mark_booking_sent(t, claims[0][0], method)  # type: ignore[arg-type]
            continue
        key = hashlib.sha256(f"{request_id}:{player_id}".encode()).hexdigest()[:40]
        order = await find_order(t, payer_user_id, key)
        if order:
            order_id = order["id"]
        else:
            order_id = await create_order(
                t,
                {"payerUserId": payer_user_id, "providerId": provider_id, "kind": "booking", "requestId": key, "payMethod": method},  # type: ignore[typeddict-item]
            )
        await t.query(repo.SET_ORDER_IDS, [[c[0] for c in claims], order_id])
        now = clock.business_now()
        subtotal = sum(c for _, c, _ in claims)
        for bid, cents, _ in claims:
            await t.query(repo.MARK_SENT_AT, [bid, method, cents, now])
        first = next(b for b in bookings if b["id"] == claims[0][0])
        session = sessions[first["sessionId"]]
        dates = dates_list_text([sessions[next(b for b in bookings if b["id"] == c[0])["sessionId"]] for c in claims], session["timezone"])
        payee = await get_payee(t, provider_id)
        await enqueue(
            t,
            {
                "userId": payee["userId"],
                "kind": "payment.sent",
                "title": sent_text(claims[0][2]["playerName"], subtotal, method),  # type: ignore[arg-type]
                "body": f"{session['title']}, {dates}. Check your {PAY_METHOD_LABELS[method]} and mark it paid.",
                "link": f"/sessions/{first['sessionId']}",
                "dedupeKey": f"payment.sent:{order_id}",
            },
        )
        await post_weekly_payment_sent(t, first, session, f"payment_sent:{first['id']}:{order_id}", subtotal, method, dates)  # type: ignore[arg-type]
    return {"totalCents": total, "method": method} if due else None


async def booking_refund_sent(t: Db, provider_id: str, booking_id: str, by_user_id: str, refund_id: str | None = None) -> bool:
    booking = await lock_own_booking(t, provider_id, booking_id)
    done = await mark_refund_sent(t, {"bookingId": booking_id}, by_user_id, refund_id)
    if not done:
        return False
    coach = await maybe_one(t, repo.COACH_OF_BOOKING, [booking_id])
    assert coach is not None
    await enqueue(
        t,
        {
            "userId": booking["bookedByUserId"],
            "kind": "payment.refund_sent",
            "title": refund_sent_text(coach["name"], done["amountCents"], done["method"]),
            "body": f"{coach['title']} · {booking['playerName']}.",
            "link": booking_path(booking_id),
            "dedupeKey": f"payment.refund_sent:{','.join(done['ids'])}",
        },
    )
    sess = await t.query(repo.SESSION_OF_BOOKING, [booking["sessionId"]])
    if sess:
        first_id = "".join(c for c in done["ids"][0] if c.isascii() and (c.isalnum() or c in "_.-"))[:60] if done["ids"] else "sent"
        await post_refund_update(
            t,
            booking,
            {"providerId": booking["providerId"], "providerName": coach["name"], "startsAt": sess[0]["startsAt"], "timezone": sess[0]["timezone"]},
            done["amountCents"],
            first_id or "sent",
        )
    return True
