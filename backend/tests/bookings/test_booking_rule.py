from __future__ import annotations

from app.core import clock, db
from app.domains.bookings.service import terms as terms_svc
from app.domains.bookings.service.attendance import mark_attendance
from app.domains.bookings.service.booking_rule import booking_rule
from app.domains.bookings.service.records import require_booking
from app.domains.schedule.service.sessions import require_session
from tests import world


async def _coach_with_rule(database: db.Db, window: int, late: int, noshow: int) -> dict:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET cancel_window_hours = $2, late_cancel_fee_pct = $3, no_show_fee_pct = $4, venmo_handle = 'coach-rule' WHERE id = $1",
        [teacher["providerId"], window, late, noshow],
    )
    return teacher


async def _booked(database: db.Db, teacher: dict, person: dict, price_cents: int = 5000, **changes) -> tuple[str, str]:
    group = await world.lesson(teacher, priceCents=price_cents, methods=["venmo"], audience="adults", **changes)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await world.booked(person, session["id"], method="venmo")
    return made["booking"]["id"], session["id"]


async def _rule_cols(database: db.Db, booking_id: str) -> tuple:
    [row] = await database.query("SELECT cancel_window_hours, late_cancel_fee_pct, no_show_fee_pct FROM bookings WHERE id = $1", [booking_id])
    return (row["cancel_window_hours"], row["late_cancel_fee_pct"], row["no_show_fee_pct"])


async def test_rule_stamped_at_booking(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 100)
    person = await world.player()
    booking_id, _ = await _booked(database, teacher, person)
    assert await _rule_cols(database, booking_id) == (48, 50, 100)


async def test_cancel_uses_stamped_rule_after_coach_change(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 100)
    person = await world.player()
    booking_id, session_id = await _booked(database, teacher, person)
    await database.query("UPDATE providers SET cancel_window_hours = 0, late_cancel_fee_pct = 0, no_show_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    await database.query("UPDATE sessions SET starts_at = now() + interval '1 hour' WHERE id = $1", [session_id])
    booking = await require_booking(database, booking_id)
    session = await require_session(database, session_id)
    found = terms_svc.cancellation_terms(
        booking,
        session,
        clock.ms(clock.business_now()),
        by_provider=False,
    )
    assert found["late"] is True
    assert "$25" in found["summary"]


async def test_two_bookings_half_and_nothing(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 100)
    first = await world.player()
    first_id, first_session = await _booked(database, teacher, first)
    await database.query("UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    second = await world.player()
    second_id, second_session = await _booked(database, teacher, second, startTime="19:30")
    assert await _rule_cols(database, first_id) == (48, 50, 100)
    assert await _rule_cols(database, second_id) == (48, 0, 100)
    await database.query("UPDATE sessions SET starts_at = now() + interval '1 hour' WHERE id = ANY($1)", [[first_session, second_session]])
    b1 = await require_booking(database, first_id)
    b2 = await require_booking(database, second_id)
    s1 = await require_session(database, first_session)
    s2 = await require_session(database, second_session)
    now = clock.ms(clock.business_now())
    late = terms_svc.cancellation_terms(b1, s1, now, by_provider=False)
    free = terms_svc.cancellation_terms(b2, s2, now, by_provider=False)
    assert "$25" in late["summary"]
    assert "$25" not in free["summary"]


async def test_pre_change_booking_falls_back_to_live(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 100)
    person = await world.player()
    booking_id, _ = await _booked(database, teacher, person)
    await database.query("UPDATE bookings SET cancel_window_hours = NULL, late_cancel_fee_pct = NULL, no_show_fee_pct = NULL WHERE id = $1", [booking_id])
    await database.query("UPDATE providers SET cancel_window_hours = 12, late_cancel_fee_pct = 25, no_show_fee_pct = 75 WHERE id = $1", [teacher["providerId"]])
    assert await booking_rule(database, booking_id) == {"cancelWindowHours": 12, "lateCancelFeePct": 25, "noShowFeePct": 75}


async def test_booking_rule_reads_stamped(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 100)
    person = await world.player()
    booking_id, _ = await _booked(database, teacher, person)
    await database.query("UPDATE providers SET cancel_window_hours = 0, late_cancel_fee_pct = 0, no_show_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    assert await booking_rule(database, booking_id) == {"cancelWindowHours": 48, "lateCancelFeePct": 50, "noShowFeePct": 100}


async def test_no_show_uses_stamped_rule(database: db.Db) -> None:
    teacher = await _coach_with_rule(database, 48, 50, 50)
    person = await world.player()
    booking_id, session_id = await _booked(database, teacher, person)
    await database.query("UPDATE providers SET no_show_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    await database.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() - interval '30 minutes' WHERE id = $1", [session_id])
    await mark_attendance(database, teacher["providerId"], booking_id, "no_show")
    [row] = await database.query("SELECT balance_due_cents FROM bookings WHERE id = $1", [booking_id])
    assert row["balance_due_cents"] == 2500
