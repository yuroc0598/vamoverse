from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, CurrentUser, Database
from app.api.route import ApiRoute
from app.domains.students.service.client_context import coach_client_context
from app.domains.students.types import ClientContext

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)
UserId = Annotated[str, Path(alias="userId", min_length=1, max_length=80)]


@router.get("/client-context/{userId}", summary="Whether an adult is one of your active clients, with your prepaid summary for them.")
async def get_client_context(db: Database, _coach: CoachId, actor: CurrentUser, user_id: UserId) -> ClientContext:
    return await coach_client_context(db, actor, user_id)
