from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import paid as paid_repo
from app.domains.bookings.service import allocation as allocation_svc
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service import sent as sent_svc
from app.domains.bookings.service.access import require_player_side, with_effects
from app.domains.bookings.service.allocation_holds import decline_request
from app.domains.bookings.service.attendance import mark_attendance
from app.domains.bookings.service.charges import change_paid_method, mark_not_paid, unmark_paid_externally, waive_fee
from app.domains.bookings.service.paid import mark_paid_externally
from app.domains.bookings.service.queries import get_booking_detail
from app.domains.payments.service.core import cancel_open_checkouts, close_checkouts, expire_checkouts
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.payments.service.receipts import UNDO_MINUTES
from app.domains.schedule.service.sessions import require_session
from app.shared import time
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import ADMIT_COPY, MARK_PAID_COPY, PAID_FIX_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.coach_schemas import Attendance, ChangePaid, MarkPaid
    from app.domains.bookings.types import Admitted, ApprovedBooking, Booking, BookingDetail, BookingMessage, MarkedPaid, RefundMarked, SetAttendanceOutcome
    from app.domains.payments.schemas import MarkSent


async def approve_booking(db: Db, provider_id: str, booking_id: str, version: str | None = None, allow_over_limit: bool = False) -> ApprovedBooking:
    async with tx() as t:
        booking = await placing_svc.approve_request(t, provider_id, booking_id, version, allow_over_limit)
    payer_rows = await maybe_one(db, commands_repo.PAYER_NAME, [booking.get("bookedByUserId")])
    payer = (payer_rows or {}).get("name") or booking.get("playerName", "")
    session = await require_session(db, booking.get("sessionId", ""))
    name = first_name(booking.get("playerName", ""))
    when = time.format_date_time(session["startsAt"], session.get("timezone", ""), {"hour": None, "minute": None}).replace(", ", " ", 1)
    when_text = f"{when}, {time.format_time(session['startsAt'], session.get('timezone', ''))}"
    outcome = "confirmed" if booking.get("status") == "confirmed" else "waitlisted" if booking.get("status") == "waitlisted" else "offered"
    return {
        **booking,
        "message": text.fill(ADMIT_COPY["firstInLine"] if booking.get("status") == "waitlisted" else ADMIT_COPY["inTold"], name=name, payer=payer),
        "outcome": outcome,
        "whenText": when_text,
        "confirmedLine": text.fill_all(ADMIT_COPY["inLine"], name=name, when=when_text) if outcome == "confirmed" else None,
    }


async def decline_booking(provider_id: str, booking_id: str) -> BookingMessage:
    async with tx() as t:
        booking = await decline_request(t, provider_id, booking_id)
    return {**booking, "message": text.fill(ADMIT_COPY["declinedTold"], name=first_name(booking.get("playerName", "")))}


async def admit_booking(provider_id: str, booking_id: str) -> Admitted:
    async with tx() as t:
        done = await allocation_svc.admit_booking(t, provider_id, booking_id)
    return {"message": done["message"]}


async def admit_booking_strict(provider_id: str, booking_id: str, version: str, allow_over_limit: bool) -> Admitted:
    async with tx() as t:
        done = await allocation_svc.admit_booking(t, provider_id, booking_id, version, allow_over_limit)
    return {"message": done["message"]}


async def set_attendance(db: Db, provider_id: str, booking_id: str, wish: Attendance) -> Booking:
    async def run(t: Db) -> SetAttendanceOutcome:
        outcome = await mark_attendance(t, provider_id, booking_id, wish.outcome, bool(wish.waive_fee))
        return {"result": outcome["booking"], "effects": outcome["effects"]}

    return await with_effects(db, run)


async def waive_booking_fee(provider_id: str, booking_id: str) -> Booking:
    async with tx() as t:
        return await waive_fee(t, provider_id, booking_id)


async def mark_booking_paid(db: Db, provider_id: str, booking_id: str, wish: MarkPaid) -> MarkedPaid:
    async with tx() as t:
        pages = await cancel_open_checkouts(t, {"bookingId": booking_id})
        booking, _receipt = await mark_paid_externally(t, provider_id, booking_id, wish.method, seen_cents=wish.seen_cents, got_it_cents=wish.got_it_cents)
        out_pages = pages
    await expire_checkouts(out_pages)
    await close_checkouts(db, {"bookingId": booking_id})
    message = MARK_PAID_COPY["done"]
    state = await maybe_one(db, paid_repo.MARK_EXTERN_STATE, [booking_id])
    if state and state["paymentStatus"] == "due" and state["balanceDueCents"]:
        message = f"{message}, {format_money(state['balanceDueCents'])} left to pay"
    return {
        **booking,
        "message": message,
        "undoLabel": MARK_PAID_COPY["undo"],
        "undoUntil": clock.now() + timedelta(minutes=UNDO_MINUTES),
    }


async def undo_mark_booking_paid(provider_id: str, booking_id: str) -> BookingMessage:
    async with tx() as t:
        booking = await unmark_paid_externally(t, provider_id, booking_id)
    return {**booking, "message": MARK_PAID_COPY["undone"]}


async def change_booking_paid(provider_id: str, booking_id: str, wish: ChangePaid) -> BookingMessage:
    async with tx() as t:
        booking = await change_paid_method(t, provider_id, booking_id, wish.method)
    return {**booking, "message": text.fill(PAID_FIX_COPY["changed"], method=PAY_METHOD_LABELS[wish.method])}


async def mark_booking_not_paid(provider_id: str, booking_id: str) -> BookingMessage:
    async with tx() as t:
        booking = await mark_not_paid(t, provider_id, booking_id)
    return {**booking, "message": PAID_FIX_COPY["markedNotPaid"]}


async def mark_booking_refund_sent(provider_id: str, user_id: str, booking_id: str, refund_id: str | None) -> RefundMarked:
    async with tx() as t:
        sent = await sent_svc.booking_refund_sent(t, provider_id, booking_id, user_id, refund_id)
    return {"sent": sent}


async def mark_booking_sent(db: Db, actor: Actor, booking_id: str, wish: MarkSent, link: str | None) -> BookingDetail:
    await require_player_side(db, actor, booking_id, link, "say it was paid")
    async with tx() as t:
        await sent_svc.mark_booking_sent(t, booking_id, wish.method, wish.seenAmountCents)
        await freeze_payment_purpose(t, booking_id=booking_id)
    await close_checkouts(db, {"bookingId": booking_id})
    return await get_booking_detail(db, actor, booking_id, link)
