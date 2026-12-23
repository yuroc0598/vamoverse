from __future__ import annotations

from app.core import clock
from app.core.db import Db
from app.domains.schedule.repo import virtual as repo


async def release_empty_virtual(t: Db, provider_id: str, session_id: str | None = None) -> int:
    released = await t.query(repo.RELEASE_SQL, [provider_id, session_id, clock.fixture_business_now()])
    if released:
        await t.query(repo.ARCHIVE_EMPTY_SQL, [[r["offeringId"] for r in released]])
    return len(released)
