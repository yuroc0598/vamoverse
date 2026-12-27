from __future__ import annotations

from datetime import UTC, datetime

from app.core import db
from app.domains.calendar.service.coach_week import calendar_days
from app.domains.calendar.service.feed import feed_items
from app.domains.calendar.service.list import calendar_list
from app.domains.chat.repo import thread_dates as thread_dates_repo
from app.domains.notifications.repo import reminders as reminders_repo
from app.domains.progress.repo.lessons import lesson_sql
from app.domains.todo.repo import todo_list as todo_repo
from tests import world


async def _placed(database: db.Db) -> tuple[dict, dict, dict, str, str]:
    teacher = await world.coach("Alex Places")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Places")
    noah = await world.junior(parent, "Noah Places", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await database.query("INSERT INTO courts (id, provider_id, name) VALUES ('crt_old', $1, 'Sunset Court')", [teacher["providerId"]])
    await database.query("INSERT INTO courts (id, provider_id, name) VALUES ('crt_new', $1, 'Riverside Court 3')", [teacher["providerId"]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour", locationName="Club A")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [srow["id"], noah["id"]])
    await database.query(
        "UPDATE sessions SET court_id = 'crt_old', starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [srow["id"]]
    )
    return teacher, parent, noah, srow["id"], booking["id"]


async def _read_all(database: db.Db, teacher: dict, parent: dict, noah: dict, session_id: str, booking_id: str) -> dict[str, str | None]:
    now = datetime.now(UTC).isoformat()
    coach = await calendar_list(db.db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, from_=world.in_days(0), to=world.in_days(2))
    family = await calendar_list(db.db, {"userId": parent["userId"], "providerId": None}, from_=world.in_days(0), to=world.in_days(30))
    days = await calendar_days(db.db, teacher["providerId"], teacher["userId"], world.in_days(0), world.in_days(1))
    teach = next(i for i in coach["items"] if i["id"] == f"session:{session_id}")
    mine = next(i for i in family["items"] if i["id"].startswith("booking:") and (i.get("link") or {}).get("sessionId") == session_id)
    day = next(item for day in days["days"] for item in day["items"] if item["id"] == f"session:{session_id}")
    coach_feed = next(i for i in await feed_items(db.db, teacher["userId"]) if i["uid"] == f"session-{session_id}")
    family_feed = next(i for i in await feed_items(db.db, parent["userId"]) if i["uid"] == f"booking-{booking_id}")
    upcoming = await db.db.query(reminders_repo.UPCOMING, [now])
    reminder = next(r["location"] for r in upcoming if r["bookingId"] == booking_id)
    [hist] = await db.db.query(lesson_sql(""), [session_id, noah["id"]])
    [offering] = await db.db.query("SELECT offering_id FROM sessions WHERE id = $1", [session_id])
    [chat] = await db.db.query(thread_dates_repo.SESSION_ROWS, [session_id, offering["offering_id"], now])
    await db.db.query("UPDATE bookings SET status = 'offered' WHERE id = $1", [booking_id])
    todos = await db.db.query(todo_repo.MINE, [parent["userId"], now])
    todo = next(r["locationName"] for r in todos if r["id"] == booking_id)
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
    return {
        "coach-list": teach["place"],
        "family-list": mine["place"],
        "coach-day": day["place"],
        "coach-feed": coach_feed["location"],
        "family-feed": family_feed["location"],
        "reminder": reminder,
        "history": hist["courtName"],
        "chat-date": chat["title"],
        "todo": todo,
    }


async def test_moved_place_reads_same_everywhere(database: db.Db) -> None:
    teacher, parent, noah, session_id, booking_id = await _placed(database)
    await db.db.query("UPDATE sessions SET location_name = 'Central Park Courts' WHERE id = $1", [session_id])
    text = await _read_all(database, teacher, parent, noah, session_id, booking_id)
    assert text == dict.fromkeys(text, "Central Park Courts"), text
    await db.db.query("UPDATE sessions SET court_id = 'crt_new', location_name = NULL WHERE id = $1", [session_id])
    court = await _read_all(database, teacher, parent, noah, session_id, booking_id)
    assert court == dict.fromkeys(court, "Riverside Court 3"), court
