from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.sessions import session_for_token

if TYPE_CHECKING:
    from app.domains.accounts.types import TokenAuth


async def auth_for_token(db: Db, token: str) -> TokenAuth | None:
    session = await session_for_token(db, token)
    actor = await load_actor(db, session["userId"]) if session else None
    if session is None or actor is None:
        return None
    if session["resettingPassword"]:
        actor["next"], actor["resettingPassword"] = "setPassword", True
    return {"actor": actor, "kind": session["kind"], "authSessionKey": session["id"]}
