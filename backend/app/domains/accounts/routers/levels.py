from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import Database, Visitor
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.accounts.service.players import tier_options
from app.domains.accounts.types import TierOption

router = APIRouter(prefix="/levels", tags=["players"], route_class=ApiRoute)


@router.get("", summary="The levels a player without a rating can pick. Red, orange and green ball are for juniors only.")
async def list_levels(
    db: Database,
    actor: Visitor,
    junior: Annotated[bool, Query()] = False,
    player_id: Annotated[str | None, Query(alias="playerId")] = None,
) -> Complete[TierOption]:
    return {"items": await tier_options(db, actor, player_id, junior)}
