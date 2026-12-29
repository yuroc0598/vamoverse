import re

import httpx
import pytest

from app.core import db as _db
from app.domains.payments.service import core as payments_core
from app.domains.payments.service.processor import get_processor as real_get_processor
from app.domains.settlement.service.settlement import run_payment_jobs
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _card_teacher(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher


async def test_failed_refund_stays_requested_until_accepted(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []
    failing = {"once": True}

    async def fake_processor() -> object:
        inner = await real_get_processor()

        class Processor:
            async def refund(self, intent: str, total: int, payment_id: str) -> None:
                calls.append((intent, total, payment_id))
                if failing["once"]:
                    failing["once"] = False
                    raise RuntimeError("processor down")
                return await inner.refund(intent, total, payment_id)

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
    [row] = await _db.db.query("SELECT refund_requested_cents AS req, refunded_cents AS done FROM payments WHERE id = $1", [payment])
    assert (row["req"], row["done"]) == (4000, 0)
    jobs = await run_payment_jobs(_db.db)
    assert jobs["refunds"] == 1
    [done] = await _db.db.query("SELECT refunded_cents AS refunded, status FROM payments WHERE id = $1", [payment])
    assert (done["refunded"], done["status"]) == (4000, "refunded")
    assert len(calls) == 2


async def test_camp_register_records_method_and_card_returns_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _card_teacher(api)
    event = await world.camp(teacher, methods=["card", "venmo"], audience="all", options=[{"label": "Whole camp", "priceCents": 24000}])
    eid, oid = event["event"]["id"], event["options"][0]["id"]
    parent = await world.player("Dan Parent")
    junior = await world.junior(parent, "Leo Kim", 2015)
    venmo = await api.post(
        f"/v1/events/{eid}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": oid, "playerId": junior["id"], "photoConsent": True, "method": "venmo"},
    )
    assert venmo.status_code == 201, venmo.text[:200]
    assert venmo.json()["registration"]["payMethod"] == "venmo"
    assert venmo.json()["checkoutUrl"] is None
    parent2 = await world.player("Eve Parent")
    junior2 = await world.junior(parent2, "Eli Kim", 2015)
    card = await api.post(
        f"/v1/events/{eid}/registrations",
        headers=keyed(await on_the_phone(parent2)),
        json={"optionId": oid, "playerId": junior2["id"], "photoConsent": True, "method": "card"},
    )
    assert card.status_code == 201, card.text[:200]
    assert card.json()["registration"]["payMethod"] == "card"
    assert isinstance(card.json()["checkoutUrl"], str)
