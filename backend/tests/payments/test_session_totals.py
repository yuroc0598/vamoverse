from app.core import db, ids
from app.domains.payments.repo import core as core_repo
from app.domains.payments.repo import receipts as receipts_repo
from app.domains.payments.service import payhow as payhow_svc
from app.domains.payments.service import session_totals as totals_svc
from tests import world


async def _booking_with_session(database: db.Db) -> tuple[str, str, str]:
    teacher = await world.coach()
    await payhow_svc.update_pay_how(teacher["providerId"], venmo_handle="alex-tennis")
    lesson = await world.lesson(teacher, priceCents=5000, methods=["venmo"])
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 LIMIT 1", [lesson["offering"]["id"]])
    person = await world.player()
    booking = await world.booked(person, session["id"])
    return teacher["providerId"], session["id"], booking["booking"]["id"]


async def test_session_totals_accumulate_legs(database: db.Db) -> None:
    provider_id, session_id, booking_id = await _booking_with_session(database)
    [person] = await database.query("SELECT booked_by_user_id FROM bookings WHERE id = $1", [booking_id])
    [mine] = await database.query(
        core_repo.INSERT_PAYMENT + " RETURNING id",
        [ids.new_id("pay"), provider_id, person["booked_by_user_id"], "booking", booking_id, None, 5000, 0, "off_session", None, "stripe", None, 0, None],
    )
    await database.query("UPDATE payments SET paid_at = now(), status = 'succeeded' WHERE id = $1", [mine["id"]])
    await database.query(receipts_repo.RECORD_RECEIPT, [ids.new_id("rc"), provider_id, booking_id, None, 1000, "venmo", None, ids.new_id("ck")])
    totals, _ = await totals_svc.session_totals_and_owed(database, provider_id, [session_id])
    assert totals[session_id] == 11000


async def test_session_totals_clamp_negative(database: db.Db) -> None:
    provider_id, session_id, booking_id = await _booking_with_session(database)
    [person] = await database.query("SELECT booked_by_user_id FROM bookings WHERE id = $1", [booking_id])
    [pay] = await database.query(
        core_repo.INSERT_PAYMENT + " RETURNING id",
        [ids.new_id("pay"), provider_id, person["booked_by_user_id"], "booking", booking_id, None, 1000, 0, "off_session", None, "stripe", None, 0, None],
    )
    await database.query("UPDATE payments SET paid_at = now(), status = 'succeeded' WHERE id = $1", [pay["id"]])
    await database.query(core_repo.REFUND_INSERT, [ids.new_id("rfd"), pay["id"], 8000, 0, 0, "app", None])
    totals, _ = await totals_svc.session_totals_and_owed(database, provider_id, [session_id])
    assert totals[session_id] == 0
