from __future__ import annotations

import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as booking_checkout_svc
from app.domains.events.service import checkout as camp_checkout_svc
from app.domains.payments.service.processor import get_processor
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at


async def _stop_camp(database: db.Db, monkeypatch, parent: dict, reg_id: str, tag: str) -> None:
    url, _ = await camp_checkout_svc.registration_checkout_url(db.db, reg_id)
    assert url, "no checkout url"
    business_at("2026-12-21T17:01:00.000Z")
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1", [reg_id])
    proc = await get_processor()
    calls: dict[str, list[str]] = {"captured": [], "released": []}

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {"type": "checkout.completed", "paymentId": payment["id"], "paymentIntentId": f"pi_dev_{tag}", "card": {"id": "pm_x"}}
    assert await apply_processor_event(database, f"evt_{tag}", event, "dev") == "processed"
    assert calls["captured"] == [] and calls["released"] == [payment["id"]], calls


async def _camp_world(database: db.Db) -> tuple[dict, dict, dict]:
    business_at("2026-12-21T16:59:00.000Z")
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Camp")
    camp = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["card"],
        options=[{"label": "Whole camp", "priceCents": 30000}],
        refund={"fullRefundDaysBefore": 0, "lateRefundPct": 0},
        schedule={"startDate": "2026-12-21", "endDate": "2026-12-23", "startTime": "09:00", "endTime": "12:00"},
    )
    return teacher, parent, camp


async def test_signup_page_names_deadline_and_new_refund(api: httpx.AsyncClient, env: None, database: db.Db, monkeypatch) -> None:
    _, parent, camp = await _camp_world(database)
    junior = await world.junior(parent, "Noah Camp", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    reg = await world.registered(parent, camp, playerId=junior["id"])
    reg_id = reg["registration"]["id"]
    await _stop_camp(database, monkeypatch, parent, reg_id, "camp1")
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=await on_the_phone(parent))).json()
    stopped = detail.get("paymentStopped")
    assert stopped is not None, "no stop on the page"
    assert stopped["lines"][0] == "Free cancelling ended Mon, Dec 21 at 9 AM.", stopped["lines"]
    assert (stopped["oldRefundCents"], stopped["newRefundCents"]) == (30000, 0), stopped


async def test_two_signups_each_name_deadline(api: httpx.AsyncClient, env: None, database: db.Db, monkeypatch) -> None:
    _, parent, camp = await _camp_world(database)
    reg_ids = []
    for name, year in (("Noah Camp", 2016), ("Leo Camp", 2018)):
        junior = await world.junior(parent, name, year)
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
        reg = await world.registered(parent, camp, playerId=junior["id"])
        reg_ids.append(reg["registration"]["id"])
    for i, reg_id in enumerate(reg_ids):
        business_at("2026-12-21T16:59:00.000Z")
        await _stop_camp(database, monkeypatch, parent, reg_id, f"camp2_{i}")
    for reg_id in reg_ids:
        detail = (await api.get(f"/v1/registrations/{reg_id}", headers=await on_the_phone(parent))).json()
        stopped = detail.get("paymentStopped")
        assert stopped is not None and stopped["lines"][0] == "Free cancelling ended Mon, Dec 21 at 9 AM.", stopped


async def test_lesson_page_names_deadline_and_new_refund(api: httpx.AsyncClient, env: None, database: db.Db, monkeypatch) -> None:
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
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_latewhy"
    )
    booking_id = done["booking"]["id"]
    await booking_checkout_svc.booking_checkout_url(db.db, booking_id)
    business_at("2026-12-03T17:01:00.000Z")
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    proc = await get_processor()
    calls: dict[str, list[str]] = {"captured": [], "released": []}

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    event = {"type": "checkout.completed", "paymentId": payment["id"], "paymentIntentId": "pi_dev_late", "card": {"id": "pm_x"}}
    assert await apply_processor_event(database, "evt_latewhy", event, "dev") == "processed"
    assert calls["captured"] == [] and calls["released"] == [payment["id"]], calls
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(parent))).json()
    stopped = detail.get("paymentStopped")
    assert stopped is not None, "no stop on the page"
    assert stopped["lines"][0] == "Free cancelling ended Thu, Dec 3 at 9 AM.", stopped["lines"]
    assert (stopped["oldRefundCents"], stopped["newRefundCents"]) == (9000, 4500), stopped
