from __future__ import annotations

from app.core import db
from app.domains.calendar.service.coach_week import calendar_days
from app.domains.calendar.service.feed import feed_items
from app.domains.calendar.service.list import calendar_list
from tests import world


async def _series(database: db.Db) -> tuple[dict, dict, dict, list[str]]:
    teacher = await world.coach("Alex Places")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Places")
    noah = await world.junior(parent, "Noah Places", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    group = await world.lesson(teacher, audience="all", capacity=4, repeatWeekdays=[1, 2, 3], endDate=world.in_days(8), locationName="Club A")
    sessions = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(sessions) == 3
    for s in sessions:
        await world.booked(parent, s["id"], playerIds=[noah["id"]])
    await database.query("INSERT INTO courts (id, provider_id, name) VALUES ('crt_river', $1, 'Riverside Court 3')", [teacher["providerId"]])
    await database.query("UPDATE sessions SET location_name = 'Meadow Park' WHERE id = $1", [sessions[1]["id"]])
    await database.query(
        "UPDATE sessions SET court_id = 'crt_river', location_name = NULL, starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'"
        " WHERE id = $1",
        [sessions[2]["id"]],
    )
    return teacher, parent, noah, [s["id"] for s in sessions]


def _places(items: list[dict], key: str) -> dict[str, str | None]:
    return {i["id"]: i.get(key) for i in items}


async def test_coach_day_shows_moved_places(database: db.Db) -> None:
    teacher, _, _, ids = await _series(database)
    seen = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(30))
    got = {item["id"]: item["place"] for day in seen["days"] for item in day["items"] if item["id"].startswith("session:")}
    assert got[f"session:{ids[0]}"] == "Club A"
    assert got[f"session:{ids[1]}"] == "Meadow Park"
    assert got[f"session:{ids[2]}"] == "Riverside Court 3"


async def test_coach_and_family_lists_show_moved_places(database: db.Db) -> None:
    teacher, parent, _, ids = await _series(database)
    coach = await calendar_list(db.db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, from_=world.in_days(0), to=world.in_days(30))
    teach = [i for i in coach["items"] if not i["id"].startswith("booking:")]
    assert _places(teach, "place") == {f"session:{ids[0]}": "Club A", f"session:{ids[1]}": "Meadow Park", f"session:{ids[2]}": "Riverside Court 3"}
    family = await calendar_list(db.db, {"userId": parent["userId"], "providerId": None}, from_=world.in_days(0), to=world.in_days(30))
    mine = sorted([i["place"] for i in family["items"] if i["id"].startswith("booking:")])
    assert mine == ["Club A", "Meadow Park", "Riverside Court 3"], mine


async def test_private_link_shows_moved_places(database: db.Db) -> None:
    teacher, parent, _, ids = await _series(database)
    coach_items = {i["uid"]: i["location"] for i in await feed_items(db.db, teacher["userId"])}
    assert coach_items[f"session-{ids[1]}"] == "Meadow Park"
    assert coach_items[f"session-{ids[2]}"] == "Riverside Court 3"
    family_items = [i["location"] for i in await feed_items(db.db, parent["userId"]) if i["uid"].startswith("booking-")]
    assert sorted(family_items) == ["Club A", "Meadow Park", "Riverside Court 3"], family_items


async def test_reminder_and_history_show_moved_place(database: db.Db) -> None:
    from app.domains.notifications.repo import reminders as reminders_repo
    from app.domains.progress.repo.lessons import lesson_sql

    _, _, noah, ids = await _series(database)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [ids[1]])
    rows = await db.db.query(reminders_repo.UPCOMING, [__import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()])
    by_booking = {r["bookingId"]: r["location"] for r in rows}
    [b1] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [ids[1], noah["id"]])
    assert by_booking[b1["id"]] == "Meadow Park"
    [row] = await db.db.query(lesson_sql(""), [ids[1], noah["id"]])
    assert row["courtName"] == "Meadow Park"
    [row2] = await db.db.query(lesson_sql(""), [ids[2], noah["id"]])
    assert row2["courtName"] == "Riverside Court 3"
