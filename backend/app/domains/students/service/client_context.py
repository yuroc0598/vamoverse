from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ratelimit import enforce_rate_limit
from app.domains.students.repo import client_context as repo
from app.domains.students.service.student_page import student_prepaid

if TYPE_CHECKING:
    from app.domains.students.types import ClientContext


async def coach_client_context(db: Db, actor: Mapping[str, Any], user_id: str) -> ClientContext:
    await enforce_rate_limit(db, f"players.clientContext:{actor['userId']}", 120, 60)
    visible = await maybe_one(db, repo.VISIBLE_SQL, [actor["userId"], user_id, True])
    if visible is None:
        raise fail.not_found("Person")
    own = await maybe_one(db, repo.OWN_CLIENT_SQL, [actor["providerId"], user_id])
    if own is None:
        return {"client": None}
    return {
        "client": {
            "playerId": own["playerId"],
            "prepaid": await student_prepaid(db, actor["providerId"], {"contactUserId": user_id, "junior": False, "status": "active"}),
        }
    }
