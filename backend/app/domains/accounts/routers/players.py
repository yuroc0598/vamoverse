from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.caller import CallerDep
from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.activity.record import safely_forget, safely_who_to_forget
from app.core.bodies import Complete
from app.domains.accounts.family_schemas import NewJunior, PlayerChanges
from app.domains.accounts.service import guardians, players
from app.domains.accounts.service.players import list_family
from app.domains.accounts.types import FamilyPlayer, Player

router = APIRouter(prefix="/players", tags=["players"], route_class=ApiRoute)
PlayerId = Annotated[str, Path(alias="playerId")]


@router.get("", summary="The player profiles you manage: yourself and your juniors.")
async def list_players(db: Database, actor: CurrentUser) -> Complete[FamilyPlayer]:
    return {"items": await list_family(db, actor)}


@router.post(
    "",
    dependencies=[ONCE, tracks("junior.added", keep=["guardianConsent"], resultId="playerId")],
    status_code=status.HTTP_201_CREATED,
    summary="Add a junior you are the parent or guardian of, with signed consent.",
)
async def add_junior(db: Database, actor: CurrentUser, who: CallerDep, wish: NewJunior) -> Player:
    return await guardians.add_junior(db, actor, wish, who.ip)


@router.delete(
    "/{playerId}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[tracks("junior.removed")],
    summary="Remove a junior you manage. Refused while they have anything coming up or settling.",
)
async def remove_junior(db: Database, actor: CurrentUser, player_id: PlayerId) -> None:
    forget = await safely_who_to_forget(db, "family.removeJunior", actor, {"playerId": player_id})
    await guardians.remove_junior(db, actor, player_id)
    if forget:
        await safely_forget(db, forget)


@router.patch("/{playerId}", summary="Change a player profile you manage. What you leave out stays as it is.")
async def update_player(db: Database, actor: CurrentUser, player_id: PlayerId, changes: PlayerChanges) -> Player:
    return await players.update_player(db, actor, player_id, changes)
