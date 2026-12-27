from typing import Annotated

from fastapi import APIRouter, Path, Response

from app.api.deps import CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ONLY_READS, ApiRoute
from app.domains.bookings.service import move_decide as move_decide_svc
from app.domains.bookings.service import move_requests as move_requests_svc
from app.domains.bookings.types import CoachMovePreview, MoveAnswersResult, MoveCard, MoveConflict, MoveRequestOutcome, PreviewConflict
from app.domains.schedule.schemas import CoachMoveAnswer, CoachMoveAsk, CoachMoveNow, CoachMovePreviewAsk, CoachRequestMoveNow, CoachRetract
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/coach", tags=["schedule"], route_class=ApiRoute)
ChangeId = Annotated[str, Path(alias="changeId")]


@router.post("/move-preview", openapi_extra=ONLY_READS, summary="See who is booked and whether a session can move before asking or moving.")
async def preview_coach_move(db: Database, coach: CoachId, body: CoachMovePreviewAsk) -> CoachMovePreview:
    return await move_requests_svc.preview_coach_move(db, coach, body.wish)


@router.post(
    "/move-requests",
    dependencies=[ONCE],
    responses={409: {"model": PreviewConflict}},
    summary="Ask everyone booked to move a session to a new time or place.",
)
async def create_coach_move_request(db: Database, coach: CoachId, me: CurrentUser, body: CoachMoveAsk, response: Response) -> MoveRequestOutcome:
    outcome = await move_requests_svc.create_coach_request(db, coach, me["userId"], body)
    response.status_code = 201 if outcome["card"] else 200
    return outcome


@router.get("/move-requests/{changeId}", summary="One move request, with every player and answer.")
async def get_coach_move_request(db: Database, coach: CoachId, me: CurrentUser, change_id: ChangeId) -> MoveCard:
    return await move_requests_svc.get_coach_card(db, coach, me["userId"], change_id)


@router.post(
    "/move-now",
    dependencies=[ONCE],
    responses={409: {"model": PreviewConflict}},
    summary="Move a class to a new time or place at once, telling everyone booked.",
)
async def move_coach_now(db: Database, coach: CoachId, me: CurrentUser, body: CoachMoveNow) -> MoveRequestOutcome:
    return await move_requests_svc.coach_move_now(db, coach, me["userId"], body)


@router.post(
    "/move-requests/{changeId}/move-now",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Move now on an open request, counting the answers already given.",
)
async def move_now_open_request(db: Database, coach: CoachId, me: CurrentUser, change_id: ChangeId, body: CoachRequestMoveNow) -> MoveRequestOutcome:
    return await move_requests_svc.request_move_now_flow(db, coach, me["userId"], change_id, body.version, body.seen_answered)


@router.post(
    "/move-requests/{changeId}/retract",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Take back an open request and keep the current time.",
)
async def retract_coach_move_request(db: Database, coach: CoachId, me: CurrentUser, change_id: ChangeId, body: CoachRetract) -> MoveCard:
    return await move_requests_svc.retract_request(db, coach, me["userId"], change_id, body.version)


@router.post(
    "/move-requests/{changeId}/answer",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Accept or decline a player's move request.",
)
async def answer_coach_move_request(db: Database, coach: CoachId, me: CurrentUser, change_id: ChangeId, body: CoachMoveAnswer) -> MoveAnswersResult:
    return await finishing_todo(
        "moves.coachAnswer",
        me,
        {"changeId": change_id, "choice": body.choice},
        lambda: move_decide_svc.answer_coach_flow(db, coach, me["userId"], change_id, body.version, body.choice),
    )
