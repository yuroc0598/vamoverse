from typing import Annotated

from fastapi import APIRouter, Path, Query
from pydantic import StringConstraints

from app.api.deps import FRESH_SPOTS, CurrentUser, Database, Visitor
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.core.bodies import Complete, Page
from app.core.fields import Day
from app.domains.events.schemas import EventKindFilter
from app.domains.events.service import host_days, host_draws, public_events
from app.domains.events.types import DrawView, EventCard, EventDaySlot, PublicEvent

router = APIRouter(prefix="", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
OptionId = Annotated[str, Path(alias="optionId")]
Area = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=80)]
Search = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=80)]
Partner = Annotated[str | None, StringConstraints(max_length=32)]


@router.get("/events", summary="Find camps and tournaments open for sign-up, soonest first.")
async def list_events(db: Database, visitor: Visitor, page: PageOf, kind: EventKindFilter = None, area: Area = None, query: Search = None) -> Page[EventCard]:
    return await public_events.list_events(db, kind, area, query, page)


@router.get("/events/{eventId}", dependencies=[FRESH_SPOTS], summary="An event public page: details, options with spots left, hosts and waiver.")
async def get_event(db: Database, visitor: Visitor, event_id: EventId, partner: Partner = None) -> PublicEvent:
    return await public_events.get_event(db, visitor, event_id, partner)


@router.get("/events/{eventId}/options/{optionId}/draw", summary="A division draw: rounds, matches, times and scores.")
async def get_draw(db: Database, visitor: Visitor, event_id: EventId, option_id: OptionId) -> DrawView:
    return await host_draws.get_draw(db, visitor, event_id, option_id)


@router.get("/event-days", summary="Event days in a date range that you host or are signed up for.")
async def list_event_days(
    db: Database,
    actor: CurrentUser,
    from_: Annotated[Day | None, Query(alias="from", description="The first day, like 2026-12-31, in your time zone.")] = None,
    to: Annotated[Day | None, Query(alias="to", description="The last day, like 2026-12-31, in your time zone.")] = None,
    days: Annotated[int, Query(ge=1, le=62)] = 14,
    offset_days: Annotated[int, Query(alias="offsetDays", ge=-62, le=365)] = 0,
) -> Complete[EventDaySlot]:
    return await host_days.list_event_days(db, actor, from_, to, days, offset_days)
