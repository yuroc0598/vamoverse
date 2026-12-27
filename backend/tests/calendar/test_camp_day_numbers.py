from __future__ import annotations

from app.core import db
from app.domains.calendar.service.list import calendar_list
from tests import world


async def test_day_numbers_include_cancelled(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    kid = await world.junior(parent, "Noah", 2016)
    camp = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["cash"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=kid["id"])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [event_id])
    assert len(days) == 3
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[1]["id"]])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(10))
    titles = [i["title"] for i in seen["items"] if i["kind"] == "camp"]
    assert titles == ["Winter Junior Camp day 1", "Winter Junior Camp day 2", "Winter Junior Camp day 3"], titles
