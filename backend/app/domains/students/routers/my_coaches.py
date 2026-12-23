from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.students.schemas import JoinCoach
from app.domains.students.service import my_coaches, students
from app.domains.students.types import JoinResult, MyCoach

router = APIRouter(prefix="/me/coaches", tags=["clients"], route_class=ApiRoute)
ProviderId = Annotated[str, Path(alias="providerId")]


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE, tracks("client.joined")],
    summary="Join a coach’s client list from their invite link or QR, yourself or a junior you manage.",
)
async def join_coach(db: Database, actor: CurrentUser, wish: JoinCoach) -> JoinResult:
    return await my_coaches.join_coach(actor, wish.code, wish.player_id)


@router.delete("/{providerId}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[tracks("client.left")], summary="Leave a coach’s client list.")
async def leave_coach(db: Database, actor: CurrentUser, provider_id: ProviderId) -> None:
    await students.leave_crew(db, actor, provider_id)


@router.get("", summary="The coaches and hitters you or your juniors train with.")
async def list_my_coaches(db: Database, actor: CurrentUser) -> Complete[MyCoach]:
    return {"items": await students.list_my_coaches(db, actor)}
