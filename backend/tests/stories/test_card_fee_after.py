import re

import httpx
import pytest

from app.core import db as _db
from app.domains.payments.service import core as payments_core
from app.domains.payments.service.processor import get_processor as real_get_processor
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _card_teacher(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)

    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider, "no provider id"
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    assert (await api.post("/v1/coach/payouts/refresh", headers=keyed(coach), json={})).status_code == 200
    handle = await api.patch("/v1/coach/pay-methods", headers=keyed(coach), json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    return teacher


async def test_saved_card_charged_after_session_gets_the_same_fee(api: httpx.AsyncClient) -> None:
    teacher = await _card_teacher(api)
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all", card_timing="after_session")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Pat Parent")
    made = await world.booked(person, session["id"], method="card")
    bid = made["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(person), json={})
    assert link.status_code == 200, link.text[:200]
    payment = link.json()["checkoutUrl"].split("id=")[1]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes' WHERE id = $1", [session["id"]])
    marked = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=keyed(await on_the_phone(teacher)), json={"outcome": "attended", "waive_fee": False})
    assert marked.status_code == 200, marked.text[:200]
    [row] = await _db.db.query(
        "SELECT amount_cents AS amount, processing_fee_cents AS fee, status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid]
    )
    assert (row["amount"], row["fee"], row["status"]) == (9000, processing_fee_cents(9000), "succeeded")
    assert row["fee"] == 300


async def test_packages_show_the_fee_before_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _card_teacher(api)
    coach = keyed(await on_the_phone(teacher))
    saved = await api.post(
        "/v1/coach/packages",
        headers=coach,
        json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "validDays": 180, "durationMinutes": 60, "kinds": ["private"], "active": True},
    )
    assert saved.status_code == 201, saved.text[:200]
    fee = processing_fee_cents(80000)
    assert (saved.json()["processingFeeCents"], saved.json()["totalCents"]) == (fee, 80000 + fee)
    listed = await api.get("/v1/coach/packages", headers=coach)
    assert listed.status_code == 200, listed.text[:200]
    [pack] = [p for p in listed.json()["items"] if p["id"] == saved.json()["id"]]
    assert pack["processingFeeCents"] == fee


async def test_failed_reversal_is_retried_without_repeating_the_refund(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:

    calls: dict[str, list] = {"refund": [], "reverse": []}
    failing = {"once": True}

    async def fake_processor() -> object:
        inner = await real_get_processor()

        class Processor:
            async def refund(self, intent: str, total: int, payment_id: str) -> None:
                calls["refund"].append((intent, total, payment_id))
                return await inner.refund(intent, total, payment_id)

            async def reverse_transfer(self, intent: str, total: int, payment_id: str) -> None:
                calls["reverse"].append((intent, total, payment_id))
                if failing["once"]:
                    failing["once"] = False
                    raise RuntimeError("stripe down")
                return await inner.reverse_transfer(intent, total, payment_id)

            def __getattr__(self, name: str) -> object:
                return getattr(inner, name)

        return Processor()

    monkeypatch.setattr(payments_core, "get_processor", fake_processor)
    teacher = await _card_teacher(api)
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all", startDate=world.in_days(9))
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(parent), json={})
    assert link.status_code == 200, link.text[:200]
    payment = link.json()["checkoutUrl"].split("id=")[1]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(parent), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    [pid] = await _db.db.query("SELECT payment_intent_id AS intent FROM payments WHERE id = $1", [payment])
    assert calls["refund"] == [(pid["intent"], 4151, payment)]
    [row] = await _db.db.query("SELECT reversed_cents AS reversed FROM payments WHERE id = $1", [payment])
    assert row["reversed"] == 0
    assert await payments_core.execute_refunds(_db.db) >= 0
    assert len(calls["refund"]) == 1
    assert calls["reverse"][-1] == (pid["intent"], 3920, payment)
    [done] = await _db.db.query("SELECT reversed_cents AS reversed FROM payments WHERE id = $1", [payment])
    assert done["reversed"] == 3920
