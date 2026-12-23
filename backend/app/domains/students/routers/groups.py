from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.students.schemas import GroupMembers, NewGroup, RenameGroup
from app.domains.students.service import groups, people
from app.domains.students.types import GroupCreated, PersonPage

router = APIRouter(prefix="/coach", tags=["groups"], route_class=ApiRoute)
GroupId = Annotated[str, Path(alias="groupId")]
PlayerId = Annotated[str, Path(alias="playerId")]


@router.post(
    "/groups",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE, tracks("group.created", count="playerIds")],
    summary="Make a group of people you coach, like Saturday drills.",
)
async def create_group(db: Database, coach: CoachId, group: NewGroup) -> GroupCreated:
    return await people.create_group(db, coach, group.name, group.player_ids)


@router.patch("/groups/{groupId}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[tracks("group.renamed")], summary="Rename a group you made.")
async def rename_group(db: Database, coach: CoachId, group_id: GroupId, changes: RenameGroup) -> None:
    await groups.rename_group(db, coach, group_id, changes.name)


@router.delete(
    "/groups/{groupId}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[tracks("group.deleted")],
    summary="Delete a group you made, and its chat. Everyone in it stays on your client list.",
)
async def delete_group(db: Database, coach: CoachId, group_id: GroupId) -> None:
    await groups.delete_group(db, coach, group_id)


@router.post(
    "/groups/{groupId}/members",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[ONCE, tracks("group.added", count="playerIds")],
    summary="Add people to a group you made.",
)
async def add_to_group(db: Database, coach: CoachId, group_id: GroupId, wish: GroupMembers) -> None:
    await groups.add_to_group(db, coach, group_id, wish.player_ids)


@router.post(
    "/groups/{groupId}/members/remove",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[ONCE, tracks("group.removed", count="playerIds")],
    summary="Take people out of a group you made. They stay on your client list.",
)
async def remove_from_group(db: Database, coach: CoachId, group_id: GroupId, wish: GroupMembers) -> None:
    await groups.remove_from_group(db, coach, group_id, wish.player_ids)


@router.get(
    "/players/{playerId}", summary="A person’s page: their family’s kids, rating, coming up, history, paid or not, your notes, and Message, Book and Invite to."
)
async def get_coach_player(db: Database, actor: CurrentUser, coach: CoachId, player_id: PlayerId) -> PersonPage:
    _ = coach
    return await people.person_page(db, actor, player_id)
