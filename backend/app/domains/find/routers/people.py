from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database, tracks
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.domains.find.schemas import PeopleQuery
from app.domains.find.service import players
from app.domains.find.types import PeoplePage, PlayerProfile

router = APIRouter(prefix="/people", tags=["people"], route_class=ApiRoute)
UserId = Annotated[str, Path(alias="userId", min_length=1, max_length=80)]


@router.post(
    "/search",
    openapi_extra=ONLY_READS,
    dependencies=[tracks("search.players", text="query", results=True)],
    summary="Search adults by name, @username or full phone number. An empty query is the default list.",
)
async def search_people(db: Database, actor: CurrentUser, page: PageOf, query: PeopleQuery) -> PeoplePage:
    return await players.search_players(db, actor, query.query, query.model_dump(by_alias=True), page)


@router.get("/{userId}", summary="The adult profile a Players row opens: name, role, city, rating and connection state.")
async def get_person(db: Database, actor: CurrentUser, user_id: UserId) -> PlayerProfile:
    return await players.player_profile(db, actor, user_id)
