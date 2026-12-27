from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

_PT = ZoneInfo("America/Los_Angeles")


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _two_days_ago_at(hour: int, minute: int) -> datetime:
    return datetime.now(_PT).replace(hour=hour, minute=minute, second=0, microsecond=0) - timedelta(days=2)


def _day_label(starts: datetime) -> str:
    at = starts.astimezone(_PT)
    return f"{at.strftime('%a, %b')} {at.day}"


async def _booked(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, title="Little Aces (6–9)", kind="group", capacity=6, priceCents=9000, methods=["venmo"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    parent = await world.player("Maya Context")
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": row["id"], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    return teacher, row["id"]


async def _attendance_context(api: httpx.AsyncClient, teacher: dict, session_id: str) -> str:
    thread = await api.get("/v1/todo/thread", headers=await on_the_phone(teacher))
    assert thread.status_code == 200, thread.text[:300]
    [item] = [i for i in thread.json()["open"] if i["id"] == f"attendance:{session_id}"]
    return item["context"]


async def test_context_names_end_and_place(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, session_id = await _booked(api)
    starts = _two_days_ago_at(9, 0)
    await db.db.query(
        "UPDATE sessions SET starts_at = $1, ends_at = $2, location_name = 'Central Park Courts' WHERE id = $3",
        [starts.isoformat(), (starts + timedelta(hours=1)).isoformat(), session_id],
    )
    assert await _attendance_context(api, teacher, session_id) == f"{_day_label(starts)} · 9–10 AM · Central Park Courts"


async def test_context_over_noon_names_both_meridians(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, session_id = await _booked(api)
    starts = _two_days_ago_at(11, 0)
    await db.db.query(
        "UPDATE sessions SET starts_at = $1, ends_at = $2, location_name = 'Central Park Courts' WHERE id = $3",
        [starts.isoformat(), (starts + timedelta(hours=1, minutes=30)).isoformat(), session_id],
    )
    assert await _attendance_context(api, teacher, session_id) == f"{_day_label(starts)} · 11 AM–12:30 PM · Central Park Courts"


async def test_context_without_place_ends_at_time(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, session_id = await _booked(api)
    starts = _two_days_ago_at(9, 0)
    await db.db.query(
        "UPDATE sessions SET starts_at = $1, ends_at = $2, location_name = NULL WHERE id = $3",
        [starts.isoformat(), (starts + timedelta(hours=1)).isoformat(), session_id],
    )
    assert await _attendance_context(api, teacher, session_id) == f"{_day_label(starts)} · 9–10 AM"


async def test_context_falls_back_to_class_court(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    court = await api.post("/v1/coach/courts", headers=_new(coach), json={"name": "Central Park Courts"})
    assert court.status_code == 201, court.text[:300]
    lesson = await world.lesson(teacher, title="Little Aces (6–9)", kind="group", capacity=6, priceCents=9000, methods=["venmo"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    parent = await world.player("Maya Context")
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": row["id"], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE offerings SET court_id = $1 WHERE id = $2", [court.json()["id"], lesson["offering"]["id"]])
    starts = _two_days_ago_at(9, 0)
    await db.db.query(
        "UPDATE sessions SET starts_at = $1, ends_at = $2, location_name = NULL, court_id = NULL WHERE id = $3",
        [starts.isoformat(), (starts + timedelta(hours=1)).isoformat(), row["id"]],
    )
    assert await _attendance_context(api, teacher, row["id"]) == f"{_day_label(starts)} · 9–10 AM · Central Park Courts"
