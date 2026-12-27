from __future__ import annotations

from app.core import db
from app.domains.calendar.service.list import calendar_list
from tests import world


async def test_clash_names_all_kids_in_session(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    for kid in (noah, leo):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    camp = await world.camp(
        teacher,
        title="Holiday Junior Open",
        audience="all",
        methods=["cash"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(2), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    lesson = await world.lesson(
        teacher,
        audience="all",
        capacity=8,
        kind="group",
        title="Group lesson",
        priceCents=6000,
        methods=["cash"],
        startDate=world.in_days(2),
        startTime="14:00",
    )
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"], leo["id"]])
    await world.registered(parent, camp, playerId=leo["id"])
    await db.db.query(
        "UPDATE sessions SET starts_at = (SELECT starts_at + interval '1 hour' FROM event_days WHERE event_id = $2 ORDER BY starts_at LIMIT 1),"
        " ends_at = (SELECT starts_at + interval '2 hours' FROM event_days WHERE event_id = $2 ORDER BY starts_at LIMIT 1) WHERE id = $1",
        [srow["id"], camp["event"]["id"]],
    )
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(10))
    camp_rows = [i for i in seen["items"] if i["kind"] == "camp"]
    assert len(camp_rows) == 1
    assert camp_rows[0]["clash"] is not None and "Noah and Leo\u2019s group lesson" in camp_rows[0]["clash"], camp_rows[0]["clash"]
