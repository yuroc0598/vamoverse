from __future__ import annotations

from typing import Any

from app.commands.registry import Context, command
from app.domains.schedule.inputs import ProviderSlug, SeriesViewInput
from app.domains.schedule.service.public import coach_schedule, view_series


@command(
    "series.view",
    access="public",
    mutates=False,
    summary="A series’ public details: title, schedule and coach, plus its upcoming sessions with your booking state when signed in. Same visibility as one session: anyone sees public, clients see clients, invite stays hidden.",
)
async def series_view(ctx: Context, data: SeriesViewInput) -> Any:
    return await view_series(ctx.db, ctx.actor, data.offering_id)


@command(
    "schedule.public",
    access="public",
    mutates=False,
    summary="Get a coach or hitter’s public page with upcoming bookable sessions. Signed in, each session also says mine: booked, invited, waitlisted or requested when you or one of your kids is on it (null otherwise), so the page can say You’re booked instead of Full. canTakeBookings is false (with no sessions or camps) until the coach has set up how they get paid; openTimes says whether open times can be offered. Each camp or tournament likewise says mine: signedUp, waitlisted (or a spot offered) or invited (the coach sent you an invite to it). Guests get no mine.",
)
async def schedule_public(ctx: Context, data: ProviderSlug) -> Any:
    return await coach_schedule(ctx.db, ctx.actor, data.slug)
