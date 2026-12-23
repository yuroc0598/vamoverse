from __future__ import annotations

from app.core.db import Db, maybe_one

PROVIDER_TIMEZONE = """SELECT timezone FROM providers WHERE id = $1"""

RECENT_TEXTS = """SELECT body, created_at AS "createdAt" FROM messages WHERE conversation_id = $1 AND kind = 'text' ORDER BY created_at DESC LIMIT 20"""


async def provider_timezone(db: Db, provider_id: str) -> str:
    row = await maybe_one(db, PROVIDER_TIMEZONE, [provider_id])
    assert row is not None
    return row["timezone"]
