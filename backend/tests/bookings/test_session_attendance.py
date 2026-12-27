from __future__ import annotations

from app.core import db
from app.domains.bookings.service import session_attendance as attendance_svc
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int, status: str) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    if placed["booking"]["status"] != status:
        await db.db.query("UPDATE bookings SET status = $2, updated_at = now() WHERE id = $1", [booking_id, status])
    return booking_id


async def test_session_attendance_marks_who_came_and_whether_it_can_change(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    past = await world.lesson(teacher, audience="all", capacity=10)
    coming = await world.lesson(teacher, audience="all", capacity=10, title="Clinic late")
    dropped = await world.lesson(teacher, audience="all", capacity=10, title="Clinic off")
    past_id = await _session_id(past["offering"]["id"])
    coming_id = await _session_id(coming["offering"]["id"])
    dropped_id = await _session_id(dropped["offering"]["id"])
    await _book_as(parent, past_id, "Noah", 2016, "attended")
    await _book_as(parent, past_id, "Leo", 2017, "no_show")
    await _book_as(parent, past_id, "Mia", 2015, "confirmed")
    await _book_as(parent, past_id, "Zoe", 2012, "waitlisted")
    await _book_as(parent, coming_id, "Eli", 2013, "confirmed")
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [past_id])
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [dropped_id])

    seen = await attendance_svc.session_attendance(db.db, [past_id, coming_id, dropped_id, "ses_missing"])
    assert [s["sessionId"] for s in seen] == [past_id, coming_id, dropped_id, "ses_missing"]
    assert seen[0]["changeable"] is True
    assert [(p["name"], p["came"]) for p in seen[0]["players"]] == [("Noah Kim", True), ("Leo Kim", False), ("Mia Kim", None)]
    assert seen[1]["changeable"] is False
    assert [(p["name"], p["came"]) for p in seen[1]["players"]] == [("Eli Kim", None)]
    assert seen[2]["changeable"] is False
    assert seen[2]["players"] == []
    assert seen[3] == {"sessionId": "ses_missing", "changeable": False, "players": []}
    assert await attendance_svc.session_attendance(db.db, []) == []
