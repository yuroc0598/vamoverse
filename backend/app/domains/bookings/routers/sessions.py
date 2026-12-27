from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import FRESH_SPOTS, CurrentUser, Database, Visitor
from app.api.route import ApiRoute
from app.domains.accounts.service.players import require_managed_player
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import session_view as session_view_svc
from app.domains.bookings.types import JoinQuote, SessionDetails

router = APIRouter(prefix="/sessions", tags=["sessions"], route_class=ApiRoute)
SessionId = Annotated[str, Path(alias="sessionId")]


@router.get("/{sessionId}", dependencies=[FRESH_SPOTS], summary="A session’s public details, plus your bookings and who you can book when signed in.")
async def get_session(db: Database, actor: Visitor, session_id: SessionId) -> SessionDetails:
    return await session_view_svc.session_view(db, actor, session_id)


@router.get("/{sessionId}/join-quote", summary="What asking to join this date means: price, terms and the version to send back.")
async def get_join_quote(db: Database, actor: CurrentUser, session_id: SessionId, player_id: Annotated[str, Query(alias="playerId")]) -> JoinQuote:
    await require_managed_player(db, actor, player_id)
    return await cards_svc.read_join_quote(db, session_id, player_id)
