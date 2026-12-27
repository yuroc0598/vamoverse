from typing import Annotated

from fastapi import APIRouter, Path, Response

from app.api.deps import CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Body
from app.core.fields import ClockTime, Day
from app.domains.bookings.types import CoachMovePreview, MoveConflict, MoveRequestOutcome, PreviewConflict
from app.domains.events.service import day_move as day_move_svc
from app.domains.schedule.schemas import CoachMovePlace, MoveNote, ReasonKey

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
DayId = Annotated[str, Path(alias="dayId")]


class DayMoveWish(Body):
    date: Day | None = None
    start_time: ClockTime | None = None
    end_time: ClockTime | None = None
    place: CoachMovePlace | None = None


class DayMovePreviewAsk(Body):
    wish: DayMoveWish


class DayMoveAsk(Body):
    wish: DayMoveWish
    version: str
    reason_key: ReasonKey | None = None
    note: MoveNote = None
    allow_overlap: bool = False
    supersedes: str | None = None


class DayMoveNow(Body):
    wish: DayMoveWish
    version: str
    reason_key: ReasonKey | None = None
    note: MoveNote = None
    allow_overlap: bool = False
    supersedes: str | None = None


@router.post(
    "/events/{eventId}/days/{dayId}/move-preview",
    openapi_extra=ONLY_READS,
    responses={409: {"model": PreviewConflict}},
    summary="See who is signed up and whether a camp day can move before asking or moving.",
)
async def preview_day_move(db: Database, coach: CoachId, me: CurrentUser, event_id: EventId, day_id: DayId, body: DayMovePreviewAsk) -> CoachMovePreview:
    return await day_move_svc.preview_day_move(db, coach, event_id, day_id, body.wish.given())


@router.post(
    "/events/{eventId}/days/{dayId}/move-requests",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}, 400: {"model": MoveConflict}},
    summary="Ask signed-up families to move a camp day.",
)
async def request_day_move(
    db: Database, coach: CoachId, me: CurrentUser, event_id: EventId, day_id: DayId, body: DayMoveAsk, response: Response
) -> MoveRequestOutcome:
    outcome = await day_move_svc.ask_day_move(
        db,
        coach,
        me["userId"],
        event_id,
        day_id,
        {
            "wish": body.wish.given(),
            "version": body.version,
            "reasonKey": body.reason_key,
            "note": body.note,
            "allowOverlap": body.allow_overlap,
            "supersedes": body.supersedes,
        },
    )
    response.status_code = 201 if outcome["card"] else 200
    return outcome


@router.post(
    "/events/{eventId}/days/{dayId}/move-now",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}, 400: {"model": MoveConflict}},
    summary="Move a camp day at once, telling everyone signed up.",
)
async def move_day_now(
    db: Database, coach: CoachId, me: CurrentUser, event_id: EventId, day_id: DayId, body: DayMoveNow, response: Response
) -> MoveRequestOutcome:
    from app.domains.bookings.service.move_requests import move_stored

    outcome = await day_move_svc.ask_day_move(
        db,
        coach,
        me["userId"],
        event_id,
        day_id,
        {
            "wish": body.wish.given(),
            "version": body.version,
            "reasonKey": body.reason_key,
            "note": body.note,
            "allowOverlap": body.allow_overlap,
            "supersedes": body.supersedes,
        },
        move_stored,
    )
    response.status_code = 201 if outcome["card"] else 200
    return outcome
