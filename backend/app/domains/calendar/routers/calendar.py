from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import FRESH_SPOTS, CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.fields import Day, says
from app.domains.calendar.service import coach_week as weeks
from app.domains.calendar.service import feed as feeds
from app.domains.calendar.service import list as lists
from app.domains.calendar.types import CalendarFeed, CalendarList, CoachDays, CoachWeeks

router = APIRouter(route_class=ApiRoute, tags=["calendar"])
ZoneQuery = Annotated[
    str | None,
    Query(alias="timezone", max_length=64, description="Your time zone, like America/Los_Angeles. Times come back in it."),
    says(lambda zone: zone not in ("true", "false"), "Use your time zone, like America/Los_Angeles."),
]
FromDay = Annotated[Day, Query(alias="from", description="The first day, like 2026-12-31.")]
ToDay = Annotated[Day, Query(alias="to", description="The last day, like 2026-12-31.")]


@router.get("/calendar", dependencies=[FRESH_SPOTS], summary="Everything you’re part of, for a date range.")
async def get_calendar(
    db: Database,
    me: CurrentUser,
    from_: FromDay,
    to: ToDay,
    timezone: ZoneQuery = None,
) -> CalendarList:
    return await lists.calendar_list(db, me, from_=from_, to=to, timezone=timezone)


@router.get("/coach/calendar/days", dependencies=[FRESH_SPOTS], summary="Your calendar as a coach, day by day.")
async def get_coach_days(db: Database, coach: CoachId, me: CurrentUser, from_: FromDay, to: ToDay) -> CoachDays:
    return await weeks.calendar_days(db, coach, me["userId"], from_, to)


@router.get("/coach/calendar/weeks", dependencies=[FRESH_SPOTS], summary="Your week summaries as a coach.")
async def get_coach_weeks(
    db: Database,
    coach: CoachId,
    me: CurrentUser,
    from_: FromDay,
    count: Annotated[int, Query(alias="count", ge=1, le=26, description="How many weeks, 1 to 26.")] = 8,
    week_start: Annotated[int, Query(alias="weekStart", ge=0, le=6, description="The weekday weeks start on: 0 is Sunday, 6 is Saturday.")] = 0,
) -> CoachWeeks:
    return await weeks.calendar_weeks(db, coach, me["userId"], from_, count, week_start)


@router.put("/calendar/feed", summary="Your private calendar link, made when you have none.")
async def create_calendar_feed(db: Database, me: CurrentUser) -> CalendarFeed:
    return await feeds.calendar_feed(db, me["userId"])


@router.post("/calendar/feed/reset", dependencies=[ONCE], summary="Replace your calendar link; the old one stops working.")
async def reset_calendar_feed(db: Database, me: CurrentUser) -> CalendarFeed:
    return await feeds.reset_calendar_feed(db, me["userId"])
