from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import Database, Visitor
from app.api.route import ApiRoute
from app.domains.schedule.service.public import coach_schedule, view_series
from app.domains.schedule.types import CoachSchedule, SeriesView

router = APIRouter(tags=["schedule"], route_class=ApiRoute)
OfferingId = Annotated[str, Path(alias="offeringId")]
Slug = Annotated[str, Path(alias="slug")]


@router.get("/offerings/{offeringId}", summary="A lesson series and its upcoming lessons, as anyone may see them.")
async def get_series(db: Database, visitor: Visitor, offering_id: OfferingId) -> SeriesView:
    return await view_series(db, visitor, offering_id)


@router.get("/coaches/{slug}/schedule", summary="A coach’s public page, with lessons anyone may book.")
async def get_coach_schedule(db: Database, visitor: Visitor, slug: Slug) -> CoachSchedule:
    return await coach_schedule(db, visitor, slug)
