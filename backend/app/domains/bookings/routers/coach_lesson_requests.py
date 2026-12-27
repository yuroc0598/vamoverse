from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.core.errors import fail
from app.domains.bookings.repo import lesson_requests as lesson_repo
from app.domains.bookings.request_schemas import Versioned
from app.domains.bookings.service import lesson_requests as lesson_svc
from app.domains.bookings.types import LessonCard, WaitingRow
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/coach/lesson-requests", tags=["coach"], route_class=ApiRoute)
RequestId = Annotated[str, Path(alias="requestId")]


async def _coach_request(db: Database, coach: str, request_id: str) -> None:
    row = await db.query(lesson_repo.GET, [request_id])
    if not row or row[0]["coachProviderId"] != coach:
        raise fail.not_found("Request")


@router.get("", summary="Who waits for a lesson with this coach, in order.")
async def list_waiting_for_lessons(db: Database, coach: CoachId) -> Complete[WaitingRow]:
    return {"items": await lesson_svc.waiting_for_coach(db, coach)}


@router.get("/{requestId}", summary="One lesson request, for the coach.")
async def get_coach_lesson_request(db: Database, coach: CoachId, request_id: RequestId) -> LessonCard:
    await _coach_request(db, coach, request_id)
    return await lesson_svc.read_lesson_card(db, request_id, "coach")


@router.post("/{requestId}/add-to-waitlist", dependencies=[ONCE, tracks("lesson.waitlisted")], summary="Put a lesson request on the waitlist.")
async def waitlist_lesson_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: Versioned) -> LessonCard:
    await _coach_request(db, coach, request_id)
    return await finishing_todo("lesson.waitlisted", actor, {"requestId": request_id}, lambda: lesson_svc.add_to_waitlist(db, request_id, wish.version))


@router.post("/{requestId}/decline", dependencies=[ONCE, tracks("lesson.declined")], summary="Decline a lesson request. The player is told.")
async def decline_lesson_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: Versioned) -> LessonCard:
    await _coach_request(db, coach, request_id)
    return await finishing_todo("lesson.declined", actor, {"requestId": request_id}, lambda: lesson_svc.decline_request(db, request_id, wish.version))


@router.post("/{requestId}/remove", dependencies=[ONCE, tracks("lesson.removed")], summary="Remove a lesson request from the waitlist. The player is told.")
async def remove_lesson_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: Versioned) -> LessonCard:
    await _coach_request(db, coach, request_id)
    return await finishing_todo("lesson.removed", actor, {"requestId": request_id}, lambda: lesson_svc.remove_from_waitlist(db, request_id, wish.version))
