from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.domains.bookings import coach_schemas
from app.domains.bookings.inputs import (
    AddPlayer,
    AttendanceInput,
    BookingId,
    ChangePaidInput,
    InvitePhone,
    InvitePlayer,
    MarkPaid,
    MarkSent,
    RefundSent,
)
from app.domains.bookings.service import coach as coach_service
from app.domains.bookings.service import coach_sessions as sessions_service
from app.domains.payments import schemas as payment_schemas


@command(
    "bookings.addPlayer",
    access="provider",
    mutates=True,
    summary="Add someone on your client list (or their junior) to a session — optionally every future session in the series (e.g. “book Maya Thursdays at 3”).",
)
async def bookings_add_player(ctx: Context, data: AddPlayer) -> Any:
    assert ctx.actor is not None
    return await sessions_service.add_player_to_session(ctx.db, ctx.provider_id, data.session_id, adopt(coach_schemas.AddPlayer, data))


@command(
    "bookings.invite",
    access="provider",
    mutates=True,
    summary="Invite a client-list player to one session: a pending ‘Invited’ row on the roster; they Accept (join + pay like a booking) or Decline in chat. Repeat call returns the same pending booking.",
)
async def bookings_invite(ctx: Context, data: InvitePlayer) -> Any:
    assert ctx.actor is not None
    return await sessions_service.invite_to_session(ctx.db, ctx.provider_id, data.session_id, adopt(coach_schemas.InvitePlayer, data))


@command(
    "bookings.invitePhone",
    access="provider",
    mutates=True,
    summary="Text a one-time session invite to a phone number: pending ‘Invited’ row once they join; cancel with clients.removeInvite. Recurring series are refused (seriesScoped:false) — phone holds are offering-scoped in 6.6.",
)
async def bookings_invite_phone(ctx: Context, data: InvitePhone) -> Any:
    assert ctx.actor is not None
    return await sessions_service.invite_phone_to_session(ctx.db, ctx.me, ctx.provider_id, data.session_id, adopt(coach_schemas.PhoneInviteToSession, data))


@command(
    "bookings.approve",
    access="provider",
    mutates=True,
    summary="Approve a player’s request to join (outside the level range or unrated).",
)
async def bookings_approve(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.approve_booking(ctx.db, ctx.provider_id, data.booking_id)


@command(
    "bookings.decline",
    access="provider",
    mutates=True,
    summary="Decline a player’s request to join.",
)
async def bookings_decline(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.decline_booking(ctx.provider_id, data.booking_id)


@command(
    "bookings.attendance",
    access="provider",
    mutates=True,
    summary="Mark a player attended or no-show. Pay-after bookings are charged when marked attended; no-shows follow your policy unless you waive the fee.",
)
async def bookings_attendance(ctx: Context, data: AttendanceInput) -> Any:
    assert ctx.actor is not None
    return await coach_service.set_attendance(ctx.db, ctx.provider_id, data.booking_id, adopt(coach_schemas.Attendance, data))


@command(
    "bookings.waiveFee",
    access="provider",
    mutates=True,
    summary="Waive a late-cancel or no-show fee (or an unpaid balance) for a booking.",
)
async def bookings_waive_fee(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.waive_booking_fee(ctx.provider_id, data.booking_id)


@command(
    "bookings.markPaid",
    access="provider",
    mutates=True,
    summary="Record that a player paid you outside the app, and how (cash, Venmo, Zelle).",
)
async def bookings_mark_paid(ctx: Context, data: MarkPaid) -> Any:
    assert ctx.actor is not None
    return await coach_service.mark_booking_paid(ctx.db, ctx.provider_id, data.booking_id, adopt(coach_schemas.MarkPaid, data))


@command(
    "bookings.unmarkPaid",
    access="provider",
    mutates=True,
    summary="Undo Mark paid within 10 minutes, if nothing else happened to that money since (no refund or money sent back). The lesson shows as not paid again.",
)
async def bookings_unmark_paid(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.undo_mark_booking_paid(ctx.provider_id, data.booking_id)


@command(
    "bookings.changePaid",
    access="provider",
    mutates=True,
    summary="Fix how a player paid you outside the app (any time after Mark paid). Writes a correcting entry; refused once money was sent back. The family isn’t told.",
)
async def bookings_change_paid(ctx: Context, data: ChangePaidInput) -> Any:
    assert ctx.actor is not None
    return await coach_service.change_booking_paid(ctx.provider_id, data.booking_id, adopt(coach_schemas.ChangePaid, data))


@command(
    "bookings.markNotPaid",
    access="provider",
    mutates=True,
    summary="Put a lesson you marked paid back to not paid (any time). Writes a correcting entry; refused once money was sent back. The family isn’t told.",
)
async def bookings_mark_not_paid(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.mark_booking_not_paid(ctx.provider_id, data.booking_id)


@command(
    "bookings.admit",
    access="provider",
    mutates=True,
    summary="Admit a player from the waitlist into a full session: adds one place and gives it to them, the same way as when a spot opens.",
)
async def bookings_admit(ctx: Context, data: BookingId) -> Any:
    assert ctx.actor is not None
    return await coach_service.admit_booking(ctx.provider_id, data.booking_id)


@command(
    "bookings.markSent",
    access="user",
    mutates=True,
    summary="Tell the coach you sent what you owe by Venmo or Zelle. Pauses automatic payment reminders until they mark it paid or say it hasn’t arrived.",
)
async def bookings_mark_sent(ctx: Context, data: MarkSent) -> Any:
    assert ctx.actor is not None
    return await coach_service.mark_booking_sent(ctx.db, ctx.me, data.booking_id, adopt(payment_schemas.MarkSent, data), data.token)


@command(
    "bookings.refundSent",
    access="provider",
    mutates=True,
    summary="Mark a direct refund on your booking as sent (Venmo, Zelle or cash). Optional refundId limits the action to that refund; without it, marks all unsent refunds on the booking. The payer is told; repeating it does nothing.",
)
async def bookings_refund_sent(ctx: Context, data: RefundSent) -> Any:
    assert ctx.actor is not None
    return await coach_service.mark_booking_refund_sent(ctx.provider_id, ctx.user_id, data.booking_id, data.refund_id)
