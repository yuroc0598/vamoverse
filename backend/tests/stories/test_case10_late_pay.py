from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import checkout_quote as checkout_quote_svc
from app.domains.payments.service.processor import get_processor
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world


async def _late_fee_booking(database: db.Db) -> tuple[str, str, str]:
    from tests.stories.conftest import business_at

    business_at("2026-12-03T16:59:00.000Z")
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Late")
    junior = await world.junior(parent, "Maya Late", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, kind="private", audience="all", capacity=1, priceCents=9000, methods=["card"], startDate="2026-12-04")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = '2026-12-04T17:00:00Z', ends_at = '2026-12-04T18:00:00Z' WHERE id = $1", [session["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_late"
    )
    return done["booking"]["id"], session["id"], parent["userId"]


async def test_quote_drops_to_price_minus_fee_after_cutoff(env: None, database: db.Db) -> None:
    from tests.stories.conftest import business_at

    booking_id, _, _ = await _late_fee_booking(database)
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    before = await checkout_quote_svc.current_quote_for(db.db, payment["id"])
    assert before is not None and before["refundCents"] == 9000
    business_at("2026-12-03T17:01:00.000Z")
    after = await checkout_quote_svc.current_quote_for(db.db, payment["id"])
    assert after is not None and after["refundCents"] == 4500, after


async def test_pay_past_cutoff_stops_then_second_tap_pays(env: None, database: db.Db, monkeypatch) -> None:
    from tests.stories.conftest import business_at

    booking_id, _, _ = await _late_fee_booking(database)
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    business_at("2026-12-03T17:01:00.000Z")
    proc = await get_processor()
    calls: dict[str, list[str]] = {"captured": [], "released": []}

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {"type": "checkout.completed", "paymentId": payment["id"], "paymentIntentId": "pi_dev_late", "card": {"id": "pm_x"}}
    assert await apply_processor_event(database, "evt_late_1", event, "dev") == "processed"
    assert calls == {"captured": [], "released": [payment["id"]]}
    [row] = await database.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    from app.domains.payments.service.stopped import payment_stopped_for

    [b] = await database.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [booking_id])
    stopped = await payment_stopped_for(database, "booking", booking_id, b["status"], b["ps"])
    assert stopped is not None and stopped["lines"][0].startswith("Free cancelling ended ") and stopped["lines"][-1] == "Nothing was booked or charged."
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    assert calls["captured"] == []


async def test_card_money_goes_back_to_card_despite_cash_mark(env: None, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.bookings.service import cancelling as cancelling_svc
    from app.domains.bookings.service.cancel_quote import build_cancel_quote
    from app.domains.bookings.service.records import require_booking
    from app.domains.schedule.service.sessions import require_session
    from tests.stories.conftest import business_at

    booking_id, session_id, payer = await _late_fee_booking(database)
    [prov] = await database.query("SELECT provider_id AS id FROM bookings WHERE id = $1", [booking_id])
    await database.query(
        "UPDATE bookings SET payment_status = 'paid_external', pay_method = 'cash', card_timing = NULL, status = 'confirmed' WHERE id = $1",
        [booking_id],
    )
    await database.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents,"
        " mode, status, processor, payment_intent_id, idempotency_key) VALUES ($1, $2, $3, 'booking', $4, 9000, 300, 'checkout', 'succeeded', 'dev', $5, $1)",
        ["pay_mixedtest", prov["id"], payer, booking_id, "pi_mixedtest"],
    )
    business_at("2026-12-03T18:00:00.000Z")
    session = await require_session(database, session_id)
    assert session is not None
    quote = await build_cancel_quote(database, session, [await require_booking(database, booking_id)])
    [line] = quote["players"][0]["money"]["back"]["lines"]
    assert (line["way"], line["method"], line["priceCents"]) == ("card", None, 4500), line
    async with tx() as t:
        out = await cancelling_svc.cancel_booking(t, booking_id, by_provider=False, quiet=True)
    assert (out["terms"]["refundCents"], out["terms"]["outsideBackCents"]) == (4500, 0)
    dues = await database.query("SELECT id FROM refunds_due WHERE booking_id = $1", [booking_id])
    assert dues == []


async def test_moved_lesson_keeps_full_back_after_cutoff(env: None, database: db.Db) -> None:
    from tests.stories.conftest import business_at

    booking_id, _, _ = await _late_fee_booking(database)
    await database.query("UPDATE bookings SET moved_by_coach = true WHERE id = $1", [booking_id])
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    business_at("2026-12-03T17:01:00.000Z")
    after = await checkout_quote_svc.current_quote_for(db.db, payment["id"])
    assert after is not None and after["refundCents"] == 9000, after
