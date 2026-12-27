from app.core import db
from app.core.db import tx
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import cancelling as cancelling_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import checkout_quote as checkout_quote_svc
from app.domains.bookings.service import queries as queries_svc
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.quote_core import build_money_quote, check_money_quote
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world


async def _held_card_booking(database: db.Db) -> tuple[str, str]:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, audience="juniors", capacity=4, priceCents=5500, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_test"
    )
    return done["booking"]["id"], session["id"]


async def test_checkout_stores_a_quote_the_current_builder_matches(database: db.Db) -> None:
    booking_id, _ = await _held_card_booking(database)
    url = await checkout_svc.booking_checkout_url(db.db, booking_id)
    assert url
    [payment] = await db.db.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE booking_id = $1", [booking_id])
    assert payment["quote_version"]
    live = await checkout_quote_svc.current_quote_for(db.db, payment["id"])
    assert live is not None
    assert (live["totalCents"], live["refundCents"]) == (5696, 5500)
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True
    assert build_money_quote(live)["version"] == payment["quote_version"]


async def test_current_quote_moves_when_the_price_moves(database: db.Db) -> None:
    booking_id, session_id = await _held_card_booking(database)
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE booking_id = $1", [booking_id])
    await db.db.query("UPDATE sessions SET price_cents = 6000 WHERE id = $1", [session_id])
    await db.db.query("UPDATE bookings SET price_cents = 6000 WHERE id = $1", [booking_id])
    live = await checkout_quote_svc.current_quote_for(db.db, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is False


async def test_current_quote_is_none_when_nothing_is_payable(database: db.Db) -> None:
    booking_id, _ = await _held_card_booking(database)
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    async with tx() as t:
        await cancelling_svc.cancel_booking(t, booking_id, by_provider=False, quiet=True)
    assert await checkout_quote_svc.current_quote_for(db.db, payment["id"]) is None


async def test_deadline_pass_releases_control(database: db.Db, monkeypatch) -> None:
    booking_id, session_id = await _held_card_booking(database)
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE booking_id = $1", [booking_id])
    await database.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [session_id])
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is False
    calls: dict[str, list[str]] = {"captured": [], "released": []}
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_lesson",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_lesson_dl", event, "dev") == "processed"
    [row] = await database.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert row["outcome"]["ok"] is False
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_stopped_deadline_lines_on_booking_detail(database: db.Db, monkeypatch) -> None:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, audience="juniors", capacity=4, priceCents=5500, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_stop"
    )
    booking_id = done["booking"]["id"]
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    await database.query("UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [session["id"]])
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        return None

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        return None

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_bstop",
        "card": {"id": "pm_x", "brand": "visa", "last4": "4242"},
    }
    assert await apply_processor_event(database, "evt_bstop", event, "dev") == "processed"
    stopped = (await queries_svc.get_booking_detail(database, parent, booking_id))["paymentStopped"]
    assert stopped is not None
    assert stopped["lines"][0].startswith("Free cancelling ended ")
    assert stopped["lines"][-1] == "Nothing was booked or charged."
