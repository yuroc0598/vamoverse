from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.api.deps import CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.core.errors import fail
from app.domains.coaches.schemas import CourtChanges, CourtOrder, NewCourt
from app.domains.coaches.service import courts
from app.domains.coaches.types import Court

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)
CourtId = Annotated[str, Path(alias="courtId")]


@router.get("/courts", summary="Your home courts, all at once, in your own order.")
async def list_courts(db: Database, coach: CoachId, active_only: Annotated[bool, Query(alias="activeOnly")] = False) -> Complete[Court]:
    return {"items": await courts.list_courts(db, coach, active_only=active_only, order="manual")}


@router.post("/courts", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Add one of your courts.")
async def add_court(db: Database, coach: CoachId, court: NewCourt) -> Court:
    return await courts.add_court(db, coach, court.model_dump(by_alias=True))


@router.patch("/courts/{courtId}", summary="Change one of your courts. What you leave out stays as it is.")
async def change_court(coach: CoachId, court_id: CourtId, changes: CourtChanges) -> Court:
    return await courts.change_court(coach, court_id, changes.given())


@router.delete("/courts/{courtId}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove one of your courts.")
async def remove_court(db: Database, coach: CoachId, court_id: CourtId) -> None:
    if not await courts.delete_court(db, coach, court_id):
        raise fail.not_found("Court")


@router.put("/court-order", summary="Send every court id once, in the new order.")
async def order_courts(db: Database, coach: CoachId, order: CourtOrder) -> Complete[Court]:
    return {"items": await courts.reorder_courts(db, coach, order.court_ids)}
