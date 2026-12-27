from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.errors import fail
from app.domains.bookings.repo import lesson_requests as lesson_repo
from app.domains.bookings.request_schemas import CreateLessonRequest, Versioned
from app.domains.bookings.service import lesson_availability as availability_svc
from app.domains.bookings.service import lesson_requests as lesson_svc
from app.domains.bookings.types import LessonAvailability, LessonCard
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/lesson-requests", tags=["bookings"], route_class=ApiRoute)
RequestId = Annotated[str, Path(alias="requestId")]


async def _own_request(db: Database, actor: CurrentUser, request_id: str) -> None:
    row = await db.query(lesson_repo.GET, [request_id])
    if not row or row[0]["bookedByUserId"] != actor["userId"]:
        raise fail.not_found("Request")


@router.get("/availability", summary="Can this coach be asked for a lesson, and who already asked.")
async def get_lesson_availability(
    db: Database,
    actor: CurrentUser,
    coach_provider_id: Annotated[str | None, Query(alias="coachProviderId")] = None,
    slug: Annotated[str | None, Query()] = None,
) -> LessonAvailability:
    return await availability_svc.read_availability(db, actor, coach_provider_id, slug)


@router.post(
    "", status_code=status.HTTP_201_CREATED, dependencies=[ONCE, tracks("lesson.requested")], summary="Ask a coach for a lesson, when they have no open time."
)
async def create_lesson_request(db: Database, actor: CurrentUser, wish: CreateLessonRequest) -> LessonCard:
    provider_id = wish.coach_provider_id
    if provider_id is None:
        availability = await availability_svc.read_availability(db, actor, None, wish.slug)
        provider_id = availability["coachProviderId"]
    return await lesson_svc.create_request(db, actor, provider_id, wish.player_id, wish.kind, wish.version)


@router.get("/{requestId}", summary="One lesson request, for the family.")
async def get_lesson_request(db: Database, actor: CurrentUser, request_id: RequestId) -> LessonCard:
    await _own_request(db, actor, request_id)
    return await lesson_svc.read_lesson_card(db, request_id, "family")


@router.post("/{requestId}/take-back", dependencies=[ONCE, tracks("lesson.taken_back")], summary="Take back a lesson request.")
async def take_back_lesson_request(db: Database, actor: CurrentUser, request_id: RequestId, wish: Versioned) -> LessonCard:
    await _own_request(db, actor, request_id)
    return await finishing_todo("lesson.taken_back", actor, {"requestId": request_id}, lambda: lesson_svc.take_back_request(db, request_id, wish.version))
