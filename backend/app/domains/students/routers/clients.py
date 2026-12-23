from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.api.deps import CoachId, Database, tracks
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Page
from app.domains.students.schemas import ClientChanges, ClientSearch
from app.domains.students.service import client_list, students
from app.domains.students.service.student_page import get_student
from app.domains.students.types import Client, StudentPage

router = APIRouter(prefix="/coach/clients", tags=["clients"], route_class=ApiRoute)
PlayerId = Annotated[str, Path(alias="playerId")]


@router.get("", summary="Your client list, in pages: contact, upcoming lessons, last session, anything owed.")
async def list_clients(
    db: Database,
    coach: CoachId,
    page: PageOf,
    include_archived: Annotated[bool, Query(alias="includeArchived")] = False,
    booked: Annotated[bool, Query(alias="booked")] = False,
) -> Page[Client]:
    return await client_list.list_client_page(db, coach, page, include_archived=include_archived, booked=booked)


@router.post("/search", openapi_extra=ONLY_READS, summary="Find clients by typed name or username, in pages.")
async def search_clients(db: Database, coach: CoachId, page: PageOf, query: ClientSearch) -> Page[Client]:
    return await client_list.list_client_page(db, coach, page, search=query.search, include_archived=query.include_archived, booked=query.booked)


@router.get("/{playerId}", summary="One person’s page: upcoming lessons and camps, anything not paid, who to message.")
async def get_client(db: Database, coach: CoachId, player_id: PlayerId) -> StudentPage:
    return await get_student(db, coach, player_id)


@router.patch(
    "/{playerId}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Change private notes about a client, or archive and restore them. What you leave out stays as it is.",
)
async def update_client(db: Database, coach: CoachId, player_id: PlayerId, changes: ClientChanges) -> None:
    await students.update_client(db, coach, player_id, changes)


@router.delete(
    "/{playerId}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[tracks("client.removed")],
    summary="Remove someone from your client list. They come back if they book again.",
)
async def remove_client(db: Database, coach: CoachId, player_id: PlayerId) -> None:
    await students.remove_client(db, coach, player_id)
