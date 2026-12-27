from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.events.repo import day_move as repo

if TYPE_CHECKING:
    from app.domains.settlement.types import Effects


async def settle_asks(t: Db, effects: Effects, event_id: str, day_ids: list[str] | None, *, day_cancelled: bool = False, by_user_id: str | None = None) -> None:
    for ask in await t.query(repo.OPEN_ASKS_ON_DAYS, [event_id, day_ids]):
        effects["undecidedMoves"] = [
            *(effects.get("undecidedMoves") or []),
            {"changeId": ask["changeId"], "sessionId": None, "dayId": ask["dayId"], "wholeDate": day_cancelled, "endedByUserId": by_user_id},
        ]
