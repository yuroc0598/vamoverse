from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import FRESH_SPOTS, Database, Visitor
from app.api.route import ApiRoute
from app.domains.bookings.service import session_view as session_view_svc
from app.domains.bookings.types import SessionDetails

router = APIRouter(prefix="/sessions", tags=["sessions"], route_class=ApiRoute)
SessionId = Annotated[str, Path(alias="sessionId")]


@router.get("/{sessionId}", dependencies=[FRESH_SPOTS], summary="A session’s public details, plus your bookings and who you can book when signed in.")
async def get_session(db: Database, actor: Visitor, session_id: SessionId) -> SessionDetails:
    return await session_view_svc.session_view(db, actor, session_id)
