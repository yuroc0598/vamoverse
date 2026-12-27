from __future__ import annotations

from app.core import db
from app.domains.schedule.service import sessions as sessions_svc
from tests import world


async def test_offered_upcoming_keeps_cancelled_with_state(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    assert teacher["providerId"] is not None
    lesson = await world.lesson(teacher, audience="all", capacity=10, priceCents=4000, methods=["cash"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [row["id"]])
    everything = await sessions_svc.offered_sessions(db.db, teacher["providerId"], "upcoming")
    by_id = {r["id"]: r for r in everything}
    assert row["id"] in by_id
    assert by_id[row["id"]]["status"] == "cancelled"
