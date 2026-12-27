from __future__ import annotations

from app.core import db
from app.domains.progress.service import lessons as lessons_svc
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_past_lesson_rows_carry_booking_and_paid_state(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2017)
    mia = await world.junior(parent, "Mia", 2015)
    for junior in (noah, leo, mia):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed_noah = await world.booked(parent, session_id, playerIds=[noah["id"]])
    placed_leo = await world.booked(parent, session_id, playerIds=[leo["id"]])
    placed_mia = await world.booked(parent, session_id, playerIds=[mia["id"]])
    await db.db.query("UPDATE bookings SET payment_status = 'paid' WHERE id = $1", [placed_noah["booking"]["id"]])
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', sent_method = 'venmo', sent_at = now(), sent_cents = 4000 WHERE id = $1",
        [placed_leo["booking"]["id"]],
    )
    await db.db.query("UPDATE bookings SET payment_status = 'due' WHERE id = $1", [placed_mia["booking"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])

    viewer = {"userId": teacher["userId"], "providerId": teacher["providerId"]}
    seen = await lessons_svc.lesson_past(db.db, viewer, session_id, noah["id"])
    assert seen["participant"]["bookingId"] == placed_noah["booking"]["id"]
    assert seen["participant"]["payment"]["paidState"] == "paid"
    assert seen["roster"] is not None
    assert [(r["name"], r["bookingId"], r["payment"]["paidState"]) for r in seen["roster"]] == [
        ("Noah Kim", placed_noah["booking"]["id"], "paid"),
        ("Leo Kim", placed_leo["booking"]["id"], "reported"),
        ("Mia Kim", placed_mia["booking"]["id"], "not_paid"),
    ]
