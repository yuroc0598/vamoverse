from __future__ import annotations

from app.core import db
from app.domains.calendar.service.list import calendar_list
from tests import world


async def test_family_entries_carry_class_size(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight")
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour", startDate=world.in_days(3))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    noah = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(30))
    by_title = {i["title"]: i for i in seen["items"] if i["id"].startswith("booking:")}
    assert by_title["Clinic eight"]["capacity"] == 8
    assert by_title["Solo hour"]["capacity"] is None
