from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import Database, Visitor
from app.api.route import ONLY_READS, ApiRoute
from app.core.fields import Day
from app.domains.availability.schemas import Role, SlotQuoteAsk
from app.domains.availability.service import open as open_times
from app.domains.availability.service import slot_quote as quotes
from app.domains.availability.service.refusals import invalid_input
from app.domains.availability.types import OpenTimes, SlotQuote

router = APIRouter(route_class=ApiRoute, tags=["open-times"])
Slug = Annotated[str, Path(alias="slug", min_length=1, max_length=40, description="The coach's public name from their page link.")]


@router.get("/coaches/{slug}/open-times", summary="A coach’s bookable times, day by day, with price and length.")
async def list_open_times(
    db: Database,
    who: Visitor,
    slug: Slug,
    role: Annotated[Role | None, Query(alias="role", description="Private lessons or paid hitting. Leave it out for both.")] = None,
    from_: Annotated[Day | None, Query(alias="from", description="The first day, like 2026-12-31. Defaults to today.")] = None,
    days: Annotated[int, Query(alias="days", ge=1, le=42, description="How many days to show, 1 to 42.")] = 42,
    for_player_id: Annotated[
        str | None, Query(alias="forPlayerId", description="Ask prices for someone else, like your kid. Leave it out for yourself.")
    ] = None,
) -> OpenTimes:
    return await invalid_input(open_times.open_availability(db, who, slug, role, from_, days, for_player_id))


@router.post("/open-times/quote", openapi_extra=ONLY_READS, summary="What one open time costs and how it can be paid for.")
async def quote_open_time(db: Database, who: Visitor, ask: SlotQuoteAsk) -> SlotQuote:
    return await quotes.slot_quote(db, who, ask.slot_token)
