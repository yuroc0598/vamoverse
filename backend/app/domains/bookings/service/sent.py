from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import sent as repo
from app.domains.bookings.service.booking_updates import post_payment_sent_update, post_refund_update
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.owed import get_owed
from app.domains.bookings.service.pending_checkout import refuse_while_checkout_pending
from app.domains.bookings.service.records import lock_booking, lock_own_booking
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import check_sent_method, get_payee, how_to_pay, pay_note, sent_text
from app.domains.payments.service.refunds_due import mark_refund_sent, refund_sent_text
from app.shared.time import format_date_time
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, OwedBooking
    from app.domains.payments.types import HowToPay
    from app.shared.types import SentMethod


async def booking_how_to_pay(db: Db, booking: Mapping[str, Any], owed: OwedBooking | None) -> HowToPay | None:
    if owed is None:
        return None
    return how_to_pay(
        {
            "payee": await get_payee(db, owed["providerId"]),
            "accepted": owed["acceptedMethods"],
            "chosen": booking["payMethod"],
            "amountCents": owed["amountCents"],
            "note": pay_note(owed["sessionTitle"], owed["startsAt"], owed["timezone"], booking["playerName"]),
            "claim": owed,
        }
    )


async def mark_booking_sent(t: Db, booking_id: str, method: SentMethod) -> None:
    locked = await lock_booking(t, booking_id)
    booking: Booking = locked["booking"]
    order_id = booking.get("orderId")
    members = [m["id"] for m in await t.query(repo.ORDER_MEMBERS, [order_id])] if order_id else [booking_id]
    owed = await get_owed(t, booking_id)
    if owed is None:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if owed["sentAt"]:
        return
    await refuse_while_checkout_pending(t, {"bookingIds": members, "orderId": booking.get("orderId")})
    payee = await get_payee(t, owed["providerId"])
    check_sent_method(payee, owed["acceptedMethods"], method)
    rows = await t.query(repo.MARK_SENT, [booking_id, method, owed["amountCents"]])
    sent_at = rows[0]["sentAt"]
    day = format_date_time(owed["startsAt"], owed["timezone"], {"hour": None, "minute": None})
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
        {"providerId": owed["providerId"], "providerName": owed["providerName"], "kind": owed["sessionKind"], "title": owed["sessionTitle"]},
        owed["amountCents"],
        method,
    )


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
