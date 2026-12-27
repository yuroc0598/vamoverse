from __future__ import annotations

from datetime import timedelta
from typing import Any

from app.core import clock, db
from app.core.db import tx
from app.domains.bookings.service import move_time as move_svc
from app.domains.bookings.service.cancelling import cancel_booking
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import process_charges
from tests import world


async def _coach(name: str = "Tim Teacher", window: int = 24, fee: int = 0) -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com', "
        "cancel_window_hours = $3, late_cancel_fee_pct = $4 WHERE id = $1",
        [teacher["providerId"], stripe, window, fee],
    )
    return teacher


async def _saved_card(payer: Any, tag: str) -> None:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, 'dev', 'visa', '4242', true)",
        [f"pm_ct_{tag}", payer["userId"]],
    )


async def _day_before_class(teacher: Any, **changes: Any) -> Any:
    base = {"priceCents": 9300, "methods": ["card"], "cardTiming": "day_before", "capacity": 8}
    base.update(changes)
    return await world.lesson(teacher, **base)


async def _session(offering_id: str) -> dict[str, Any]:
    [row] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row


async def _book_with_card(payer: Any, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="card")
    return made["booking"]["id"]


async def _payments(booking_id: str) -> list[Any]:
    return await db.db.query("SELECT id, status, purpose, amount_cents FROM payments WHERE booking_id = $1 ORDER BY created_at, id", [booking_id])


async def test_day_before_books_confirmed_and_sweep_charges_once(database: db.Db) -> None:
    teacher = await _coach()
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("Pay Pam")
    await _saved_card(payer, "once")
    booking_id = await _book_with_card(payer, session["id"])
    [row] = await db.db.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment_status"], row["card_timing"]) == ("confirmed", "due", "day_before")
    assert await _payments(booking_id) == []
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        await charge_day_before(db.db)
        [payment] = await _payments(booking_id)
        assert (payment["status"], payment["purpose"], payment["amount_cents"]) == ("pending", "booking", 9300)
        assert await process_charges(db.db, [payment["id"]]) == 1
    finally:
        clock.pin(None)
    [paid] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (paid["status"], paid["payment_status"]) == ("confirmed", "paid")


async def test_exactly_at_the_moment_nothing_is_charged(database: db.Db) -> None:
    teacher = await _coach("Moment Mo")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    first = await world.player("First Finn")
    await _saved_card(first, "edge1")
    first_id = await _book_with_card(first, session["id"])
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment)
    try:
        await charge_day_before(db.db)
        assert await _payments(first_id) == []
        async with tx() as t:
            cancelled = await cancel_booking(t, first_id, by_provider=False)
        assert cancelled["terms"]["feeCents"] == 0
    finally:
        clock.pin(None)
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first_id])
    assert row["status"] == "cancelled"
    assert await _payments(first_id) == []
    second = await world.player("Second Sue")
    await _saved_card(second, "edge2")
    second_id = await _book_with_card(second, session["id"])
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        [payment] = await _payments(second_id)
        assert payment["status"] == "pending"
    finally:
        clock.pin(None)


async def test_booking_after_the_moment_charges_at_once(database: db.Db) -> None:
    teacher = await _coach("Late Lou")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("Rush Ruby")
    clock.pin(session["starts_at"] - timedelta(hours=20))
    try:
        booking_id = await _book_with_card(payer, session["id"])
    finally:
        clock.pin(None)
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment_status"]) == ("held", "due")
    [payment] = await _payments(booking_id)
    assert (payment["status"], payment["purpose"], payment["amount_cents"]) == ("pending", "booking", 9300)


async def test_cancel_before_the_moment_ends_the_plan(database: db.Db) -> None:
    teacher = await _coach("Cancel Cid")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("Quit Quinn")
    await _saved_card(payer, "plan")
    booking_id = await _book_with_card(payer, session["id"])
    async with tx() as t:
        await cancel_booking(t, booking_id, by_provider=False)
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        assert await _payments(booking_id) == []
    finally:
        clock.pin(None)


async def test_move_takes_the_charge_along(database: db.Db) -> None:
    teacher = await _coach("Move Max")
    from datetime import date

    start = date.fromisoformat(world.in_days(2))
    group = await _day_before_class(teacher, kind="private", capacity=1, startDate=start.isoformat(), repeatWeekdays=[start.weekday()])
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [group["offering"]["id"]])
    assert len(rows) >= 2
    session, target = rows[0], rows[1]
    payer = await world.player("Move Mia")
    await _saved_card(payer, "move")
    booking_id = await _book_with_card(payer, session["id"])
    await move_svc.move_booking(db.db, payer, booking_id, target["id"], None)
    old_moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(old_moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        assert await _payments(booking_id) == []
    finally:
        clock.pin(None)
    new_moment = target["starts_at"] - timedelta(hours=24)
    clock.pin(new_moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        [payment] = await _payments(booking_id)
        assert payment["status"] == "pending"
    finally:
        clock.pin(None)


async def test_price_change_after_booking_does_not_touch_the_charge(database: db.Db) -> None:
    teacher = await _coach("Price Pat")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("Frost Fay")
    await _saved_card(payer, "frost")
    booking_id = await _book_with_card(payer, session["id"])
    await db.db.query("UPDATE sessions SET price_cents = 12000 WHERE id = $1", [session["id"]])
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        [payment] = await _payments(booking_id)
        assert payment["amount_cents"] == 9300
    finally:
        clock.pin(None)


async def test_failed_card_matches_weekly(database: db.Db) -> None:
    teacher = await _coach("Fail Fred")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    single = await world.player("Solo Sol")
    single_id = await _book_with_card(single, session["id"])
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [single_id])
    weekly = await world.player("Week Wendy")
    await world.booked(weekly, session["id"], method="card")
    [weekly_row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session["id"], weekly["userId"]])
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [weekly_row["id"]])
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db, [single_id, weekly_row["id"]])
    finally:
        clock.pin(None)
    [one] = await db.db.query("SELECT payment_status, charge_failed_at IS NOT NULL AS failed FROM bookings WHERE id = $1", [single_id])
    [two] = await db.db.query("SELECT payment_status, charge_failed_at IS NOT NULL AS failed FROM bookings WHERE id = $1", [weekly_row["id"]])
    assert (one["payment_status"], one["failed"]) == ("failed", True)
    assert (two["payment_status"], two["failed"]) == ("failed", True)
    single_charges = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [single_id])
    weekly_charges = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [weekly_row["id"]])
    assert single_charges == [] and weekly_charges == []


async def test_two_children_share_one_day_before_booking(database: db.Db) -> None:
    teacher = await _coach("Family Fran")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await _day_before_class(teacher, audience="all")
    session = await _session(group["offering"]["id"])
    parent = await world.player("Pat Parent")
    await _saved_card(parent, "kids")
    await world.junior(parent, "Kim Kid", 2015)
    await world.junior(parent, "Kai Kid", 2016)
    kids = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY id", [parent["userId"]])
    made = await world.booked(parent, session["id"], method="card", playerIds=[kids[0]["id"], kids[1]["id"]])
    assert len(made["bookings"]) == 2
    ids = [b["id"] for b in made["bookings"]]
    rows = await db.db.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = ANY($1)", [ids])
    assert {(r["status"], r["payment_status"], r["card_timing"]) for r in rows} == {("confirmed", "due", "day_before")}
    moment = session["starts_at"] - timedelta(hours=24)
    clock.pin(moment + timedelta(minutes=1))
    try:
        await charge_day_before(db.db)
        first = await _payments(ids[0])
        second = await _payments(ids[1])
        assert len(first) == 1 and len(second) == 1
        assert await process_charges(db.db, [first[0]["id"], second[0]["id"]]) == 2
    finally:
        clock.pin(None)


async def test_existing_timings_unchanged(database: db.Db) -> None:
    teacher = await _coach("Old Owen")
    now_class = await _day_before_class(teacher, cardTiming="at_booking")
    now_session = await _session(now_class["offering"]["id"])
    now_payer = await world.player("Now Nora")
    now_id = await _book_with_card(now_payer, now_session["id"])
    [now_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [now_id])
    assert now_row["status"] == "held"
    [now_payment] = await _payments(now_id)
    assert (now_payment["purpose"], now_payment["amount_cents"]) == ("booking", 9300)
    after_class = await _day_before_class(teacher, cardTiming="after_session", startDate=world.in_days(3))
    after_session = await _session(after_class["offering"]["id"])
    after_payer = await world.player("After Ada")
    await _saved_card(after_payer, "after")
    after_id = await _book_with_card(after_payer, after_session["id"])
    [after_row] = await db.db.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = $1", [after_id])
    assert (after_row["status"], after_row["payment_status"], after_row["card_timing"]) == ("confirmed", "due", "after_session")
    clock.pin(after_session["starts_at"] + timedelta(days=30))
    try:
        await charge_day_before(db.db, [after_id])
        assert await _payments(after_id) == []
    finally:
        clock.pin(None)


async def test_day_before_without_saved_card_sets_up_first(database: db.Db) -> None:
    from app.domains.settlement.service import simulator as simulator_svc

    teacher = await _coach("Setup Sue")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("New Ned")
    booking_id = await _book_with_card(payer, session["id"])
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "held"
    [setup] = await _payments(booking_id)
    assert (setup["purpose"], setup["amount_cents"]) == ("card_setup", 0)
    await simulator_svc.simulate(db.db, "checkout", setup["id"])
    [done] = await db.db.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = $1", [booking_id])
    assert (done["status"], done["payment_status"], done["card_timing"]) == ("confirmed", "due", "day_before")
