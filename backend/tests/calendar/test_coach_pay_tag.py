from __future__ import annotations

from datetime import timedelta

from app.core import db
from app.domains.calendar.service.coach_week import pay_tag_of, reported_by
from tests import world


def _row(session_id: str, kind: str, capacity: int) -> dict:
    return {"id": session_id, "kind": kind, "capacity": capacity}


def test_check_tag_wins_for_any_kind() -> None:
    unpaid = {"sessions": {}, "events": {}}
    assert pay_tag_of(_row("ses_1", "group", 8), unpaid, {}, {"ses_1"}) == {"kind": "check", "text": "Check payment"}
    assert pay_tag_of(_row("ses_1", "hitting", 1), unpaid, {}, {"ses_1"}) == {"kind": "check", "text": "Check payment"}
    assert pay_tag_of(_row("ses_1", "private", 1), unpaid, {}, {"ses_1"}) == {"kind": "check", "text": "Check payment"}


def test_paid_and_nothing_stay_as_they_were() -> None:
    unpaid = {"sessions": {}, "events": {}}
    assert pay_tag_of(_row("ses_1", "private", 1), unpaid, {"ses_1": {"credit": False, "paid": True}}, set()) == {
        "kind": "paid",
        "text": "Paid",
    }
    assert pay_tag_of(_row("ses_1", "group", 8), unpaid, {"ses_1": {"credit": False, "paid": True}}, set()) is None
    assert pay_tag_of(_row("ses_1", "private", 1), unpaid, {}, set()) is None


async def test_reported_sessions_list_until_confirmed(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    lesson = await world.lesson(teacher, audience="all", capacity=8)
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    junior = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, s["id"], playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    start, end = world.now_utc() - timedelta(days=300), world.now_utc() + timedelta(days=300)
    assert await reported_by(db.db, teacher["providerId"], start, end) == set()
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE id = $1",
        [booking_id],
    )
    assert await reported_by(db.db, teacher["providerId"], start, end) == {s["id"]}
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', paid_external_at = now() WHERE id = $1", [booking_id])
    assert await reported_by(db.db, teacher["providerId"], start, end) == set()
