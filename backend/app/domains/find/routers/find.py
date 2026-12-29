from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path, Query
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError

from app.api.deps import Database, Visitor, tracks
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.core import clock
from app.core.bodies import Page
from app.domains.find.schemas import FindQuery
from app.domains.find.service import discovery, find_page
from app.domains.find.service import find as find_service
from app.domains.find.types import CoachPage, FindResult, FoundProvider
from app.domains.schedule.types import SessionView

router = APIRouter(tags=["find"], route_class=ApiRoute)
Slug = Annotated[str, Path(min_length=1, max_length=80, description="The coach's public link name.")]
Kind = Annotated[Literal["coaching", "hitting", "any"] | None, Query(alias="type", description="Coaches, paid hitting partners, or both.")]
Area = Annotated[str | None, Query(max_length=80, description="A neighbourhood, club or town the coach teaches in.")]
Text = Annotated[str | None, Query(max_length=80, description="A name, club or area to look for.")]
What = Annotated[list[str] | None, Query(description="private, semi_private, group, hitting, camp or tournament. Left out means everything with an opening.")]
ForPlayer = Annotated[
    str | None,
    Query(alias="forPlayerId", description="One of your managed players to fit for. Left out: yourself. `none`: nobody, so every opening is listed."),
]
Audience = Annotated[Literal["adults", "kids"] | None, Query(description="Only lessons open to adults, or only lessons open to juniors.")]
MatchLevel = Annotated[
    bool | None, Query(alias="matchLevel", description="On: only what fits that player's rating. Off: everything, marked for the coach to OK.")
]
Days = Annotated[list[int] | None, Query(description="Weekdays, 0 for Sunday through 6 for Saturday.")]
Times = Annotated[list[str] | None, Query(description="morning, afternoon or evening in the slot's own timezone.")]
MaxPrice = Annotated[int | None, Query(alias="maxPriceCents", description="The most to pay, in cents. Events use their from-price.")]
MinPrice = Annotated[int | None, Query(alias="minPriceCents", description="The least to pay, in cents.")]
DateFrom = Annotated[str | None, Query(alias="dateFrom", description="First local date, like 2026-12-31. Needs dateTo too.")]
DateTo = Annotated[str | None, Query(alias="dateTo", description="Last local date, at most 90 days after dateFrom. Needs dateFrom too.")]
TimeFrom = Annotated[int | None, Query(alias="timeFromMinutes", description="Earliest start, minutes after midnight. Needs timeToMinutes too.")]
TimeTo = Annotated[int | None, Query(alias="timeToMinutes", description="Latest start, minutes after midnight. Needs timeFromMinutes too.")]


class SearchQuery(BaseModel):
    what: What = None
    for_player_id: ForPlayer = None
    audience: Audience = None
    match_level: MatchLevel = None
    days: Days = None
    times: Times = None
    q: Text = None
    area: Area = None
    max_price_cents: MaxPrice = None
    min_price_cents: MinPrice = None
    date_from: DateFrom = None
    date_to: DateTo = None
    time_from_minutes: TimeFrom = None
    time_to_minutes: TimeTo = None


def _filters(query: Annotated[SearchQuery, Query()]) -> FindQuery:
    given: dict[str, Any] = {
        "what": query.what,
        "forPlayerId": query.for_player_id,
        "audience": query.audience,
        "matchLevel": query.match_level,
        "days": query.days,
        "times": query.times,
        "q": query.q,
        "area": query.area,
        "maxPriceCents": query.max_price_cents,
        "minPriceCents": query.min_price_cents,
        "dateFrom": query.date_from,
        "dateTo": query.date_to,
        "timeFromMinutes": query.time_from_minutes,
        "timeToMinutes": query.time_to_minutes,
    }
    asked = {key: value for key, value in given.items() if value is not None}
    if query.for_player_id == "none":
        asked["forPlayerId"] = None
    try:
        return FindQuery.model_validate(asked)
    except ValidationError as wrong:
        raise RequestValidationError([{**entry, "loc": ("body", *entry["loc"])} for entry in wrong.errors()]) from wrong


def _several(given: dict[str, Any]) -> dict[str, Any]:
    return {key: found if isinstance(found := given[key], list) else [found] for key in ("what", "days", "times") if key in given}


Filters = Annotated[FindQuery, Depends(_filters)]
SEARCHED = tracks("search.find", keep=["matchLevel", "maxPriceCents"], extra=_several, text="q", results=True)


@router.get("/search", dependencies=[SEARCHED], summary="Search coaches, hitting partners, open sessions and camps by name, club or area.")
async def search(db: Database, visitor: Visitor, page: PageOf, filters: Filters) -> FindResult:
    return await find_service.find_search(db, visitor, filters, page)


@router.get("/coaches", summary="List coaches and paid hitting partners, soonest availability first.")
async def list_coaches(db: Database, visitor: Visitor, page: PageOf, kind: Kind = None, area: Area = None, query: Text = None) -> Page[FoundProvider]:
    return page.of(await discovery.find_providers(db, kind or "any", area, query, visitor["userId"] if visitor else None), lambda provider: provider["id"])


@router.get(
    "/coaches/{slug}",
    dependencies=[tracks("provider.viewed")],
    summary="A coach page: profile, where they teach, prices, open times, groups, camps and lesson packs.",
)
async def get_coach(db: Database, visitor: Visitor, slug: Slug) -> CoachPage:
    return await find_page.find_page(db, visitor, slug, clock.fixture_business_now())


@router.get("/sessions", summary="Find open group clinics in the next two weeks, by area or keyword.")
async def list_sessions(db: Database, visitor: Visitor, page: PageOf, kind: Kind = None, area: Area = None, query: Text = None) -> Page[SessionView]:
    return page.of(await discovery.find_sessions(db, kind or "any", area, query, visitor["userId"] if visitor else None), lambda session: session["id"])
