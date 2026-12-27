from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.domains.bookings.inputs import AcceptInvite, BookingToken, CancelBooking, DeclineInvite, MoveAnswer, MoveTo
from app.domains.bookings.schemas import Cancellation
from app.domains.bookings.service import cancel_request
from app.domains.bookings.service import invite_answers as invite_answers_svc
from app.domains.bookings.service import move_answers as move_answers_svc
from app.domains.bookings.service import move_time as move_time_svc


@command(
    "bookings.moveTargets",
    access="user",
    mutates=False,
    summary="“Pick another time” for a booked lesson: this coach’s other open times for the same kind of lesson at the same price, if it’s still before the free-cancel deadline. Otherwise a reason and “Ask the coach for a time”.",
)
async def bookings_move_targets(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await move_time_svc.list_move_targets(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.move",
    access="user",
    mutates=True,
    summary="Move a booked lesson to another open time from bookings.moveTargets, in one step: the new spot is taken and the old one freed. Money paid stays with the booking, and the coach is told.",
)
async def bookings_move(ctx: Context, data: MoveTo) -> Any:
    assert ctx.actor is not None
    return await move_time_svc.move_booking(ctx.db, ctx.actor, data.booking_id, data.session_id, data.token)


@command(
    "bookings.moveAnswer",
    access="user",
    mutates=True,
    summary="Answer “OK” to a coach moving your lesson. Saying nothing also counts as OK; to drop out instead, cancel (free when the coach moved it).",
)
async def bookings_move_answer(ctx: Context, data: MoveAnswer) -> Any:
    assert ctx.actor is not None
    return {"ok": True, **(await move_answers_svc.answer_booking_move(ctx.db, ctx.actor, data.booking_id, data.token))}


@command(
    "bookings.acceptChange",
    access="user",
    mutates=True,
    summary="Accept a coach’s move of your lesson (latest revision only; a newer move re-opens acceptance). Same effect as answering OK.",
)
async def bookings_accept_change(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await move_answers_svc.accept_lesson_change(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.declineChange",
    access="user",
    mutates=True,
    summary="Decline a coach’s move: free cancel of only this learner’s occurrence (never siblings or the series). Latest revision only.",
)
async def bookings_decline_change(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await move_answers_svc.decline_lesson_change(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.acceptInvite",
    access="user",
    mutates=True,
    summary="Accept a coach’s invitation (optionally every invite in that series), choosing how you’ll pay (`method`) when the session offers several. Uses a saved card when available; otherwise returns a payment link for card.",
)
async def bookings_accept_invite(ctx: Context, data: AcceptInvite) -> Any:
    assert ctx.actor is not None
    return await invite_answers_svc.accept_invites(ctx.db, ctx.actor, data.booking_id, data.token, data.all_in_series, data.method, data.sent, data.use_credit)


@command(
    "bookings.cancel",
    access="user",
    mutates=True,
    summary="Cancel a booking. Players get refunds/credits per the cancellation policy; coaches removing a player always refund in full.",
)
async def bookings_cancel(ctx: Context, data: CancelBooking) -> Any:
    assert ctx.actor is not None
    return await cancel_request.cancel(ctx.db, ctx.actor, data.booking_id, adopt(Cancellation, data), data.token)


@command(
    "bookings.declineInvite",
    access="user",
    mutates=True,
    summary="Decline a coach’s invitation to a session (or, with `allInSeries`, every open invite in that series for the same player; the coach gets one notice).",
)
async def bookings_decline_invite(ctx: Context, data: DeclineInvite) -> Any:
    assert ctx.actor is not None
    return await invite_answers_svc.decline_invite_request(ctx.db, ctx.actor, data.booking_id, data.token, data.all_in_series)
