from __future__ import annotations

from app.core.db import Db, maybe_one

EVENT_HOST = """SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'"""


async def event_host(db: Db, event_id: str, user_id: str) -> dict | None:
    return await maybe_one(db, EVENT_HOST, [event_id, user_id])
