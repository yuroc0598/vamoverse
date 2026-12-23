from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.return_url import return_url
from app.core.text import fill, fill_all
from app.domains.bookings.repo import orders as repo
from app.domains.bookings.service import links, records
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service import pending_checkout as pending_svc
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.types import SeatAsk
from app.domains.notifications.service import outbox as outbox_svc
from app.domains.payments.service import core as pay_core
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import orders as pay_orders
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import format, time
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.wording import CLAIMS_COPY, ORDER_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, LockedOrder, OrderInput, OwingEntry, PlacedOrder
    from app.domains.payments.types import NewPayment, OrderRow
    from app.domains.schedule.types import SessionView
    from app.shared.types import SentMethod

MIN_CHECKOUT_MS = 31 * 60_000
MAX_CHECKOUT_MS = 23 * 3_600_000


def _when(s: SessionView) -> str:
    return time.format_date_time(s["startsAt"], s["timezone"])


async def _order_bookings(db: Db, order_id: str) -> list[Booking]:
    ids = await db.query(repo.order_booking_ids(), [order_id])
    out = []
    for r in ids:
        out.append(await records.require_booking(db, r["id"]))
    return out


async def _spots_left(t: Db, session: SessionView) -> int:
    rows = await t.query(repo.SPOTS_LEFT, [session.get("id")])
    return max(0, session.get("capacity", 0) - rows[0]["n"])


def _not_enough_spots(left: int) -> AppError:
    if left <= 0:
        text = ORDER_COPY["noneLeft"]
    elif left == 1:
        text = ORDER_COPY["notEnoughSpotsOne"]
    else:
        text = fill(ORDER_COPY["notEnoughSpots"], n=str(left))
    return fail.conflict(text, {"reason": "not_enough_spots", "spotsLeft": left})


async def place_booking_order(t: Db, order: OrderInput) -> PlacedOrder:
    session = order["session"]
    players = order["players"]
    booked_by_user_id = order["bookedByUserId"]
    existing = await pay_orders.find_order(t, booked_by_user_id, order["requestId"])
    if existing:
        bookings = await _order_bookings(t, existing["id"])
        pending = await t.query(repo.PENDING_ORDER_PAYMENTS, [existing["id"]])
        return {
            "orderId": existing["id"],
            "bookings": bookings,
            "paymentIds": [p["id"] for p in pending],
            "message": _message_for(bookings, session),
        }
    left = await _spots_left(t, session)
    if left < len(players):
        raise _not_enough_spots(left)
    card = order.get("method") == "card" and session.get("priceCents", 0) > 0
    shares = pay_orders.fee_shares([session.get("priceCents", 0) for _ in players]) if card else [0 for _ in players]
    order_id = await pay_orders.create_order(
        t,
        {
            "payerUserId": booked_by_user_id,
            "providerId": session.get("providerId"),
            "kind": "booking",
            "requestId": order["requestId"],
            "payMethod": order.get("method"),
        },
    )
    bookings: list[Booking] = []
    payment_ids: list[str] = []
    for i, player in enumerate(players):
        try:
            placed = await placing_svc.place_booking(
                t,
                ask=SeatAsk(
                    session=session,
                    player=player,
                    booked_by_user_id=booked_by_user_id,
                    method=order.get("method"),
                    order={"id": order_id, "feeShareCents": shares[i], "position": i},
                    quiet=True,
                ),
                use_credit=False,
            )
        except AppError as error:
            raise AppError(
                error.code,
                fill(ORDER_COPY["notEligible"], name=first_name(player.get("displayName", "")), reason=error.message),
                {**(error.details or {}), "playerId": player.get("id")},
            ) from error
        if placed["booking"].get("orderId") != order_id:
            raise fail.conflict(
                fill(ORDER_COPY["alreadyBooked"], name=first_name(player.get("displayName", ""))),
                {"reason": "already_booked", "playerId": player.get("id")},
            )
        if placed["booking"].get("status") == "waitlisted":
            raise _not_enough_spots(await _spots_left(t, session))
        if placed["booking"].get("status") == "requested":
            raise fail.conflict(
                fill(fill_all(ORDER_COPY["needsApproval"], name=first_name(player.get("displayName", ""))), coach=first_name(session.get("providerName", ""))),
                {"reason": "needs_approval", "playerId": player.get("id")},
            )
        bookings.append(placed["booking"])
        _payment_id = placed.get("paymentId")
        if _payment_id:
            payment_ids.append(_payment_id)
    if all(b.get("status") == "confirmed" for b in bookings):
        await placing_svc.tell_booked(t, session, bookings)
    return {"orderId": order_id, "bookings": bookings, "paymentIds": payment_ids, "message": _message_for(bookings, session)}


def _message_for(bookings: list[Booking], session: SessionView) -> str:
    names = pay_orders.players_text([b.get("playerName", "") for b in bookings])
    if all(b.get("status") == "confirmed" for b in bookings):
        return fill(ORDER_COPY["bookedTitle"], title=session.get("title", "")) + f" · {names}."
    first = bookings[0] if bookings else {}
    return (
        "Complete payment to confirm your spots."
        if collection_of(pay_method=first.get("payMethod"), card_timing=first.get("cardTiming")) == "card_now"
        else "Save a card to confirm. You’ll be charged later."
    )


async def booking_order_checkout_url(db: Db, order_id: str) -> str:
    stale: list[str] = []

    async with tx() as t:
        locked = (await lock_booking_order(t, order_id))["bookings"]
        locked = [b for b in locked if b.get("status") in ("held", "offered", "invited") and b.get("paymentStatus") == "due"]
        if not locked:
            raise fail.conflict("These spots can no longer be paid.", {"reason": "not_payable"})
        now_collection = collection_of(pay_method=locked[0].get("payMethod"), card_timing=locked[0].get("cardTiming")) == "card_now"
        kept = await pay_orders.reuse_group(
            t,
            order_id,
            [
                {
                    "id": b["id"],
                    "amountCents": b.get("priceCents", 0) if now_collection else 0,
                    "feeCents": (b.get("feeShareCents") or 0) if now_collection else 0,
                }
                for b in locked
            ],
            "booking_id",
        )
        if kept:
            bookings = locked
            ids = kept
        else:
            stale.extend(await pay_orders.cancel_order_checkouts(t, order_id))
            await pay_orders.reshare_order(t, order_id)
            fresh = await _order_bookings(t, order_id)
            by_id = {f["id"]: f for f in fresh}
            out: list[str] = []
            for b in locked:
                share = by_id.get(b["id"], {}).get("feeShareCents") or 0
                params: NewPayment = {
                    "providerId": b.get("providerId"),
                    "payerUserId": b.get("bookedByUserId"),
                    "bookingId": b["id"],
                    "orderId": order_id,
                    "purpose": "booking" if now_collection else "card_setup",
                    "amountCents": b.get("priceCents", 0) if now_collection else 0,
                }
                if now_collection:
                    params["processingFeeCents"] = share
                out.append(await pay_core.create_checkout_payment(t, params))
            bookings = locked
            ids = out
    if stale:
        await pay_core.expire_checkouts(stale)
    session = await sched_sessions.require_session(db, bookings[0]["sessionId"])
    now_collection = collection_of(pay_method=bookings[0].get("payMethod"), card_timing=bookings[0].get("cardTiming")) == "card_now"
    first = bookings[0]
    hold_ms = clock.ms(first.get("holdExpiresAt") or first.get("offerExpiresAt") or clock.now())
    now_ms = clock.ms(clock.now())
    deadline = hold_ms
    names = pay_orders.players_text([b.get("playerName", "") for b in bookings])
    return await pay_core.open_checkout(
        db,
        ids[0],
        description=f"{session.get('title')} · {_when(session)} · {names}"
        if now_collection
        else f"Save your card for {session.get('title')} · {names}. Nothing is charged now.",
        success_url=return_url(
            f"{links.booking_path(bookings[0]['id'])}&{'paid' if now_collection else 'saved'}=1",
            "paid" if now_collection else "card_saved",
        ),
        cancel_url=return_url(f"/s/{session.get('id')}", "cancelled"),
        expires_at=clock.from_ms(min(now_ms + MAX_CHECKOUT_MS, max(now_ms + MIN_CHECKOUT_MS, deadline))),
        items=[{"paymentId": ids[i], "name": f"{session.get('title')} · {b.get('playerName', '')}"} for i, b in enumerate(bookings)],
    )


async def booking_order_balance_url(db: Db, order: OrderRow) -> str:
    async with tx() as t:
        locked = (await lock_booking_order(t, order["id"]))["bookings"]
        owing: list[OwingEntry] = []
        claimed: list[str] = []
        for b in locked:
            owed = await owed_svc.get_owed(t, b["id"])
            if owed and not owed.get("sentAt"):
                owing.append({"b": b, "owed": owed})
            elif owed:
                claimed.append(owed.get("providerName", ""))

        def waiting(coach: str) -> AppError:
            first = (text.split_words(text.trim(coach)) or [coach])[0]
            return fail.conflict(fill_all(CLAIMS_COPY["waitingConfirm"], coach=first), {"reason": "claim_pending"})

        if not owing and claimed:
            raise waiting(claimed[0])
        if not await pay_orders.order_is_pay_later(t, order["id"]) and (claimed or await pay_orders.order_has_open_claim(t, "bookings", order["id"])):
            raise waiting(claimed[0] if claimed else (owing[0]["owed"].get("providerName", "") if owing else ""))
        if not owing:
            raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
        if any(not o["owed"].get("canPayByCard") for o in owing):
            raise fail.conflict(
                f"{owing[0]['owed'].get('providerName')} doesn’t take cards. Pay them another way.",
                {"reason": "coach_cannot_take_cards"},
            )
        shares = pay_orders.fee_shares([o["owed"].get("amountCents", 0) for o in owing])
        await t.query(repo.CANCEL_PENDING_BOOKING_CHECKOUTS, [[o["b"]["id"] for o in owing]])
        out: list[str] = []
        for i, o in enumerate(owing):
            out.append(
                await pay_core.create_checkout_payment(
                    t,
                    {
                        "providerId": o["owed"].get("providerId"),
                        "payerUserId": o["owed"].get("bookedByUserId"),
                        "bookingId": o["b"]["id"],
                        "orderId": order["id"],
                        "purpose": "booking",
                        "amountCents": o["owed"].get("amountCents", 0),
                        "processingFeeCents": shares[i],
                    },
                )
            )
        ids = out
        owing_out = owing
    names = pay_orders.players_text([o["b"].get("playerName", "") for o in owing_out])
    first_owed = owing_out[0]["owed"]
    return await pay_core.open_checkout(
        db,
        ids[0],
        description=f"{first_owed.get('sessionTitle')} · {time.format_date_time(first_owed.get('startsAt'), first_owed.get('timezone', ''))} · {names}",
        success_url=return_url(f"{links.booking_path(owing_out[0]['b']['id'])}&paid=1", "paid"),
        cancel_url=return_url(links.booking_path(owing_out[0]["b"]["id"]), "cancelled"),
        expires_at=clock.from_ms(clock.ms(clock.now()) + MAX_CHECKOUT_MS),
        items=[{"paymentId": ids[i], "name": f"{o['owed'].get('sessionTitle')} · {o['b'].get('playerName', '')}"} for i, o in enumerate(owing_out)],
    )


async def mark_booking_order_sent(t: Db, order: OrderRow, method: SentMethod) -> None:
    await t.query(repo.ADVISORY_LOCK, [order.get("providerId")])
    bookings = (await lock_booking_order(t, order["id"]))["bookings"]
    owing: list[OwingEntry] = []
    for b in bookings:
        owed = await owed_svc.get_owed(t, b["id"])
        if owed and not owed.get("sentAt"):
            owing.append({"b": b, "owed": owed})
    if not owing:
        if any(b.get("paymentStatus") in ("due", "failed") for b in bookings):
            return
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    await pending_svc.refuse_while_checkout_pending(t, {"bookingIds": [b["id"] for b in bookings], "orderId": order["id"]})
    payee = await pay_direct.get_payee(t, order.get("providerId", ""))
    pay_direct.check_sent_method(payee, owing[0]["owed"].get("acceptedMethods", []), method)
    rows = await t.query(repo.CLOCK_NOW, [])
    at = rows[0]["at"]
    for o in owing:
        await t.query(
            repo.MARK_SENT,
            [o["b"]["id"], method, o["owed"].get("amountCents", 0), at],
        )
    total = sum(o["owed"].get("amountCents", 0) for o in owing)
    payer_rows = await t.query(repo.PAYER_NAME, [order.get("payerUserId")])
    payer = payer_rows[0]["name"] if payer_rows else ""
    await outbox_svc.enqueue(
        t,
        {
            "userId": payee.get("userId"),
            "kind": "payment.sent",
            "title": fill(
                ORDER_COPY["sentTitle"],
                payer=payer,
                amount=format.format_money(total),
                method=PAY_METHOD_LABELS[method],
                players=pay_orders.players_text([o["b"].get("playerName", "") for o in owing]),
            ),
            "body": fill(
                ORDER_COPY["sentBody"],
                title=f"{owing[0]['owed'].get('sessionTitle')}, "
                f"{time.format_date_time(owing[0]['owed'].get('startsAt'), owing[0]['owed'].get('timezone', ''), {'hour': None, 'minute': None})}",
                method=PAY_METHOD_LABELS[method],
            ),
            "link": f"/sessions/{owing[0]['owed'].get('sessionId')}",
            "dedupeKey": f"order.sent:{order.get('id')}:{clock.ms(at)}",
        },
    )


async def lock_booking_order(t: Db, order_id: str, *, all_sessions: bool | None = None) -> LockedOrder:
    order = await pay_orders.get_order(t, order_id)
    if not order or order.get("kind") != "booking":
        raise fail.not_found("Booking")
    if all_sessions:
        await t.query(repo.ADVISORY_LOCK, [order.get("providerId")])
    bookings = await _order_bookings(t, order_id)
    picked = bookings if all_sessions else bookings[:1]
    session_ids = sorted({b["sessionId"] for b in picked})
    for session_id in session_ids:
        await records.lock_session(t, session_id)
    for b in bookings:
        await t.query(repo.LOCK_BOOKING_ROW, [b["id"]])
    return {"order": order, "bookings": await _order_bookings(t, order_id)}
