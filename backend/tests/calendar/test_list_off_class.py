from __future__ import annotations

from app.core import db
from app.domains.calendar.service.list import calendar_list
from tests import world


async def _booked_lesson(database: db.Db, teacher: dict, parent: dict, kid: dict, n: int) -> str:
    lesson = await world.lesson(teacher, audience="all", capacity=8, title=f"Clinic {n}", priceCents=2500, methods=["cash"], startDate=world.in_days(2 + n))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[kid["id"]])
    return made["booking"]["id"]


async def test_off_class_markers(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    kid = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    declined = await _booked_lesson(database, teacher, parent, kid, 0)
    removed = await _booked_lesson(database, teacher, parent, kid, 1)
    plain = await _booked_lesson(database, teacher, parent, kid, 2)
    await db.db.query("UPDATE bookings SET status = 'cancelled', move_declined_at = now() WHERE id = $1", [declined])
    await db.db.query("UPDATE bookings SET status = 'cancelled', removed_by_provider = true WHERE id = $1", [removed])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [plain])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(10))
    by_id = {i["link"]["bookingId"]: i["status"] for i in seen["items"] if i["link"].get("bookingId")}
    assert by_id[declined] == {"key": "off_class", "label": "Off this class"}
    assert by_id[removed] == {"key": "off_class", "label": "Off this class"}
    assert by_id[plain] == {"key": "cancelled", "label": "Cancelled"}


async def test_session_cancel_wins_over_markers(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    kid = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    booking_id = await _booked_lesson(database, teacher, parent, kid, 0)
    await db.db.query("UPDATE bookings SET status = 'cancelled', move_declined_at = now() WHERE id = $1", [booking_id])
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)", [booking_id])
    seen = await calendar_list(db.db, parent, from_=world.in_days(0), to=world.in_days(10))
    [item] = [i for i in seen["items"] if i["link"].get("bookingId") == booking_id]
    assert item["status"] == {"key": "cancelled", "label": "Cancelled"}
