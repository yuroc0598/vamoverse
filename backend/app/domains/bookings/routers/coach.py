from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import FRESH_SPOTS, CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core import clock
from app.core.db import tx
from app.core.errors import fail
from app.domains.bookings.coach_schemas import Attendance, ChangePaid, MarkPaid, MarkRefundSent
from app.domains.bookings.request_schemas import AdmitWaitlisted, Versioned
from app.domains.bookings.service import cancel_preview as preview_service
from app.domains.bookings.service import coach as coach_service
from app.domains.bookings.service import request_offers as offers_svc
from app.domains.bookings.service.records import get_booking
from app.domains.bookings.types import Admitted, ApprovedBooking, Booking, BookingMessage, MarkedPaid, RefundMarked, RemovePreview, WaitPlace
from app.domains.payments.repo import claim_checks as claim_repo
from app.domains.payments.service.claim_checks import answer_target_claim
from app.domains.payments.service.receipts import UNDO_MINUTES
from app.domains.payments.types import ClaimAnswered
from app.domains.todo.service.todo_completion import finishing_todo
from app.shared.wording import MARK_PAID_COPY

router = APIRouter(prefix="/coach/bookings", tags=["coach"], route_class=ApiRoute)
BookingId = Annotated[str, Path(alias="bookingId")]


@router.post("/{bookingId}/approve", dependencies=[ONCE, tracks("booking.approved")], summary="Approve a player’s request to join.")
async def approve_booking(db: Database, actor: CurrentUser, coach: CoachId, booking_id: BookingId, wish: AdmitWaitlisted | None = None) -> ApprovedBooking:
    version = wish.version if wish else None
    allow = wish.allow_over_limit if wish else False
    return await finishing_todo(
        "bookings.approve", actor, {"bookingId": booking_id}, lambda: coach_service.approve_booking(db, coach, booking_id, version, allow)
    )


@router.post("/{bookingId}/decline", dependencies=[ONCE, tracks("booking.declined")], summary="Decline a player’s request to join.")
async def decline_booking(actor: CurrentUser, coach: CoachId, booking_id: BookingId) -> BookingMessage:
    return await finishing_todo("bookings.decline", actor, {"bookingId": booking_id}, lambda: coach_service.decline_booking(coach, booking_id))


@router.post(
    "/{bookingId}/admit", dependencies=[ONCE, FRESH_SPOTS, tracks("booking.admitted")], summary="Admit a player from the waitlist into a full session."
)
async def admit_booking(db: Database, actor: CurrentUser, coach: CoachId, booking_id: BookingId, wish: AdmitWaitlisted | None = None) -> Admitted:
    if wish is None or wish.version is None:
        return await finishing_todo("bookings.admit", actor, {"bookingId": booking_id}, lambda: coach_service.admit_booking(coach, booking_id))
    version = wish.version
    allow = wish.allow_over_limit
    return await finishing_todo(
        "bookings.admit", actor, {"bookingId": booking_id}, lambda: coach_service.admit_booking_strict(coach, booking_id, version, allow)
    )


@router.post(
    "/{bookingId}/remove-from-waitlist",
    dependencies=[ONCE, tracks("waitlist.removed")],
    summary="Take a player off the waitlist. They are told; nothing is booked or charged.",
)
async def remove_from_waitlist(db: Database, coach: CoachId, booking_id: BookingId, wish: Versioned) -> WaitPlace:
    booking = await get_booking(db, booking_id)
    if booking is None or booking["providerId"] != coach:
        raise fail.not_found("Booking")
    return await offers_svc.remove_from_waitlist_checked(db, booking_id, wish.version)


@router.put("/{bookingId}/attendance", dependencies=[tracks("attendance.marked", keep=["outcome", "waiveFee"])], summary="Mark a player attended or no-show.")
async def set_attendance(db: Database, actor: CurrentUser, coach: CoachId, booking_id: BookingId, wish: Attendance) -> Booking:
    return await finishing_todo("attendance.marked", actor, {"bookingId": booking_id}, lambda: coach_service.set_attendance(db, coach, booking_id, wish))


@router.post(
    "/{bookingId}/mark-paid",
    dependencies=[ONCE, tracks("payment.marked_paid", keep=["method"])],
    summary="Record that a player paid you outside the app, and how.",
)
async def mark_booking_paid(db: Database, actor: CurrentUser, coach: CoachId, booking_id: BookingId, wish: MarkPaid) -> MarkedPaid:
    given = {
        "bookingId": booking_id,
        **({"method": wish.method} if "method" in wish.model_fields_set else {}),
        **({"seenCents": wish.seen_cents} if "seen_cents" in wish.model_fields_set else {}),
    }
    if await db.query(claim_repo.open_target_sql("booking_id"), [booking_id, coach]):

        async def answer() -> ClaimAnswered:
            async with tx() as t:
                return await answer_target_claim(t, coach, {"bookingId": booking_id}, True, wish.method, seen_cents=wish.got_it_cents, shown=wish.shown)

        out = await finishing_todo("money.claimAnswer", actor, {"bookingId": booking_id, "got": True}, answer)
        booking = await get_booking(db, booking_id)
        assert booking is not None
        return {
            **booking,
            "message": out["message"],
            "undoLabel": MARK_PAID_COPY["undo"],
            "undoUntil": clock.now() + timedelta(minutes=UNDO_MINUTES),
        }
    return await finishing_todo("bookings.markPaid", actor, given, lambda: coach_service.mark_booking_paid(db, coach, booking_id, wish))


@router.post("/{bookingId}/mark-not-paid", dependencies=[ONCE, tracks("payment.unmarked")], summary="Put a lesson you marked paid back to not paid.")
async def mark_booking_not_paid(coach: CoachId, booking_id: BookingId) -> BookingMessage:
    return await coach_service.mark_booking_not_paid(coach, booking_id)


@router.post("/{bookingId}/undo-mark-paid", dependencies=[ONCE, tracks("payment.unmarked")], summary="Undo marking paid, within 10 minutes.")
async def undo_mark_booking_paid(coach: CoachId, booking_id: BookingId) -> BookingMessage:
    return await coach_service.undo_mark_booking_paid(coach, booking_id)


@router.post(
    "/{bookingId}/change-paid",
    dependencies=[ONCE, tracks("payment.method_fixed", keep=["method"])],
    summary="Fix how a player paid you outside the app.",
)
async def change_booking_paid(coach: CoachId, booking_id: BookingId, wish: ChangePaid) -> BookingMessage:
    return await coach_service.change_booking_paid(coach, booking_id, wish)


@router.post("/{bookingId}/refund-sent", dependencies=[ONCE, tracks("refund.sent")], summary="Mark a direct refund on a booking as sent.")
async def mark_booking_refund_sent(actor: CurrentUser, coach: CoachId, booking_id: BookingId, wish: MarkRefundSent) -> RefundMarked:
    return await coach_service.mark_booking_refund_sent(coach, actor["userId"], booking_id, wish.refund_id)


@router.post("/{bookingId}/waive-fee", dependencies=[ONCE, tracks("payment.waived")], summary="Waive a late-cancel or no-show fee for a booking.")
async def waive_booking_fee(coach: CoachId, booking_id: BookingId) -> Booking:
    return await coach_service.waive_booking_fee(coach, booking_id)


@router.get("/{bookingId}/remove-preview", dependencies=[FRESH_SPOTS], summary="What removing one player refunds and who is offered the spot.")
async def remove_booking_preview(db: Database, coach: CoachId, booking_id: BookingId) -> RemovePreview:
    return await preview_service.build_remove_preview(db, coach, booking_id)
