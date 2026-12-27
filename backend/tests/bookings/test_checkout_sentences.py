from datetime import timedelta

from app.core import clock, db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import records
from app.domains.schedule.service import sessions as sched_sessions
from tests import world


async def _day_before_booking(database: db.Db, price_cents: int = 9000) -> tuple[str, str]:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(
        teacher,
        audience="juniors",
        capacity=4,
        priceCents=price_cents,
        methods=["card"],
        startDate=(clock.now() + timedelta(days=2)).date().isoformat(),
        repeatWeekdays=[(clock.now() + timedelta(days=2)).weekday()],
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    session = rows[0]
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_test"
    )
    await db.db.query(
        "UPDATE bookings SET cancel_window_hours = 24, late_cancel_fee_pct = 100, card_timing = 'day_before' WHERE id = $1", [done["booking"]["id"]]
    )
    return done["booking"]["id"], session["id"]


async def test_day_before_sentence_names_charge_day_and_late_fee(database: db.Db) -> None:
    booking_id, session_id = await _day_before_booking(database)
    booking = await records.require_booking(db.db, booking_id)
    session = await sched_sessions.require_session(db.db, session_id)
    text = await checkout_svc.card_setup_text(db.db, booking, session)
    assert text.startswith("Free to cancel until 24 hours before. Your card is charged ")
    assert ", when free cancelling ends. If you cancel later, the late fee is $90, the full price." in text
    assert text.endswith("The $3 card fee isn\u2019t given back.")


async def test_after_lesson_sentence_stays(database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, audience="juniors", capacity=4, priceCents=9000, methods=["card"], cardTiming="after_session")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    session = rows[0]
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_test"
    )
    booking = await records.require_booking(db.db, done["booking"]["id"])
    session_view = await sched_sessions.require_session(db.db, session["id"])
    assert (
        await checkout_svc.card_setup_text(db.db, booking, session_view)
        == "Save your card. Nothing is charged now. $93 ($90 + $3 card fee) is charged after the lesson."
    )


async def test_prepaid_sentence(database: db.Db) -> None:
    booking_id, session_id = await _day_before_booking(database)
    await db.db.query("UPDATE bookings SET payment_status = 'credit' WHERE id = $1", [booking_id])
    booking = await records.require_booking(db.db, booking_id)
    session = await sched_sessions.require_session(db.db, session_id)
    assert await checkout_svc.card_setup_text(db.db, booking, session) == "To pay 1 prepaid lesson"
