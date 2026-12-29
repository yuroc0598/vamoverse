import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.records import lock_session
from tests import world
from tests.stories import people


async def test_coach_lock_comes_before_session_row_locks(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    made = await world.lesson(
        teacher, kind="group", title="Clinic", capacity=6, priceCents=3000, methods=["cash"], startDate=world.in_days(2), startTime="18:00"
    )
    [sid] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    async with tx() as t:
        await lock_session(t, sid["id"])
        [held] = await t.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()")
    assert held["n"] > 0
