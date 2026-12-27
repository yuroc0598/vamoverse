from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.events.schemas import CancelReason, DayPlanPost
from app.domains.events.service import host_days
from app.domains.events.types import CancelledDay, CancelPreview, DayPlanResult

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
DayId = Annotated[str, Path(alias="dayId")]


@router.post(
    "/events/{eventId}/days/{dayId}/cancel",
    dependencies=[ONCE],
    summary="Cancel one event day. Everyone signed up is told and refunded their share. Show the preview first and send its version.",
)
async def cancel_event_day(db: Database, actor: CurrentUser, event_id: EventId, day_id: DayId, reason: CancelReason) -> CancelledDay:
    return await host_days.cancel_event_day(db, actor, event_id, day_id, reason)


@router.get("/events/{eventId}/days/{dayId}/cancel-preview", summary="What cancelling one event day would do, before confirming.")
async def preview_cancel_event_day(db: Database, actor: CurrentUser, event_id: EventId, day_id: DayId) -> CancelPreview:
    return await host_days.preview_cancel_event_day(db, actor, event_id, day_id)


@router.post("/events/{eventId}/days/{dayId}/plan/post", dependencies=[ONCE], summary="Post a camp day plan: skills plus an optional note.")
async def post_day_plan(db: Database, actor: CurrentUser, event_id: EventId, day_id: DayId, plan: DayPlanPost) -> DayPlanResult:
    return await host_days.post_day_plan(db, actor, event_id, day_id, plan.skills, plan.note)
