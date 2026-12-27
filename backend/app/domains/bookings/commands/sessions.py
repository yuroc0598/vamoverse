from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.domains.bookings import coach_schemas
from app.domains.bookings.inputs import CancelDay, CancelSession, SessionId
from app.domains.bookings.service import coach_sessions as sessions_service


@command(
    "sessions.roster",
    access="provider",
    mutates=False,
    summary="Who is booked, waitlisted, or requesting for one of your sessions, with payment status and contact.",
)
async def sessions_roster(ctx: Context, data: SessionId) -> Any:
    assert ctx.actor is not None
    return await sessions_service.list_session_roster(ctx.db, ctx.provider_id, data.session_id)


@command(
    "sessions.cancel",
    access="provider",
    mutates=True,
    summary="Cancel one session (rain, illness): everyone booked is notified and refunded in full or has their credit returned.",
)
async def sessions_cancel(ctx: Context, data: CancelSession) -> Any:
    assert ctx.actor is not None
    return await sessions_service.cancel_session(ctx.db, ctx.provider_id, data.session_id, adopt(coach_schemas.CancelSession, data))


@command(
    "sessions.cancelDay",
    access="provider",
    mutates=True,
    summary="Rain-out: cancel all of your sessions on a date (YYYY-MM-DD, your time zone), notifying and refunding everyone.",
)
async def sessions_cancel_day(ctx: Context, data: CancelDay) -> Any:
    assert ctx.actor is not None
    return await sessions_service.cancel_lessons_on_day(ctx.db, ctx.provider_id, data.date, adopt(coach_schemas.CancelSession, data))
