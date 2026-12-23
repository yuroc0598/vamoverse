from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.core.date_range import DateRange
from app.domains.schedule.inputs import OfferedScope, SessionId, SessionMoveInput, SessionUpdateInput
from app.domains.schedule.schemas import MoveSession, UpdateSession
from app.domains.schedule.service.session_edit import preview_session_move, preview_session_update, remove_series, update_session_flow
from app.domains.schedule.service.sessions import list_coach_sessions, managed_session, offered_sessions


@command(
    "sessions.list",
    access="provider",
    mutates=False,
    summary="List your sessions (default: the next 14 days; or give days/offsetDays, or ISO from/to) with seats taken, waitlist, and requests.",
)
async def sessions_list(ctx: Context, data: DateRange) -> Any:
    return await list_coach_sessions(ctx.db, ctx.provider_id, data.from_, data.to, data.days, data.offset_days)


@command(
    "sessions.offered",
    access="provider",
    mutates=False,
    summary="Me → Sessions, I offer: one row per session you provide (title + date), upcoming or past, plus one row per camp/tournament (per-event totals, never split by day). Each group row carries its session total from the ledger (card takings, outside receipts, sent-back refunds and open receivables; never roster or sticker sums); 1:1 rows (private, paid hitting) carry the counterpart and that booking’s amount instead. Rows carry status (scheduled/cancelled/completed; published/cancelled/completed for events) for Cancelled badging; cancelled sessions stay in their time scope. unsettled is true while anyone still owes on the row (dashed income signal).",
)
async def sessions_offered(ctx: Context, data: OfferedScope) -> Any:
    return await offered_sessions(ctx.db, ctx.provider_id, data.scope or "upcoming")


@command(
    "sessions.get",
    access="provider",
    mutates=False,
    summary="Get one of your sessions, with what you can still do: change (until it starts), cancel (until it ends), rain out the day (until it starts, or while later sessions remain that day).",
)
async def sessions_get(ctx: Context, data: SessionId) -> Any:
    return await managed_session(ctx.db, ctx.provider_id, data.session_id)


@command(
    "sessions.update",
    access="provider",
    mutates=True,
    summary="Edit one session: change duration/capacity/price, add a note, record the court booking, or — for an open block with no bookings — move it, change its court or switch it between Once and Every week. Time changes with bookings go through sessions.move, where each booked learner accepts.",
)
async def sessions_update(ctx: Context, data: SessionUpdateInput) -> Any:
    return await update_session_flow(ctx.provider_id, data.session_id, adopt(UpdateSession, data))


@command(
    "sessions.removeSeries",
    access="provider",
    mutates=True,
    summary="Remove every future week of an open repeating block (open sessions only; refuses when any future week has bookings).",
)
async def sessions_remove_series(ctx: Context, data: SessionId) -> Any:
    return await remove_series(ctx.db, ctx.provider_id, data.session_id)


@command(
    "sessions.updatePreview",
    access="provider",
    mutates=False,
    summary="Before saving a session change, see who on the waitlist would get a spot (for a confirm step).",
)
async def sessions_update_preview(ctx: Context, data: SessionUpdateInput) -> Any:
    return await preview_session_update(ctx.db, ctx.provider_id, data.session_id, adopt(UpdateSession, data))


@command(
    "sessions.movePreview",
    access="provider",
    mutates=False,
    summary="Before moving one lesson to a new date, time or length: who is booked and will be told, and who paid by card (they get a full refund only if they cancel).",
)
async def sessions_move_preview(ctx: Context, data: SessionMoveInput) -> Any:
    return await preview_session_move(ctx.db, ctx.provider_id, data.session_id, adopt(MoveSession, data))


@command(
    "sessions.move",
    access="provider",
    mutates=True,
    summary="Move one lesson to a new date, time, length or court. Every booked learner goes pending on the change until they accept; no reply stays pending (never auto-accepted). Declining cancels only that learner’s occurrence, free. A newer change re-opens acceptance. Court changes apply to that date only.",
)
async def sessions_move(ctx: Context, data: SessionMoveInput) -> Any:
    return await update_session_flow(ctx.provider_id, data.session_id, adopt(MoveSession, data), allow_move=True)
