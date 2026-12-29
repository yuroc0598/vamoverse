import re

import httpx
import pytest

from app.core import db as _db
from app.domains.settlement.service import settlement as settlement_svc
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _pending_checkout(api: httpx.AsyncClient, kids: int = 1) -> tuple[dict, dict, list[str]]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    parent = await world.player("Pat Parent")
    ids = []
    for n in range(kids):
        junior = await world.junior(parent, f"Kid{n}", 2015 + n)
        await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
        ids.append(junior["id"])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": ids, "method": "card"})
    assert made.status_code == 201, made.text[:200]
    link = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/checkout", headers=await on_the_phone(parent), json={})
    assert link.status_code == 200, link.text[:200]
    payments = await _db.db.query("SELECT id FROM payments WHERE mode = 'checkout' AND status = 'pending' AND payer_user_id = $1", [parent["userId"]])
    assert payments
    return teacher, parent, [b["id"] for b in made.json()["bookings"]]


async def _age(parent_id: str) -> None:
    await _db.db.query("UPDATE payments SET created_at = now() - interval '2 days' WHERE mode = 'checkout' AND payer_user_id = $1", [parent_id])


async def test_young_checkout_is_never_asked_about(api: httpx.AsyncClient) -> None:
    _, parent, bids = await _pending_checkout(api)
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert tally == {"checked": 0, "expired": 0, "completed": 0, "kept": 0, "failed": 0}
    denied = await api.post(f"/v1/bookings/{bids[0]}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert denied.status_code == 409, denied.text[:200]


async def test_open_checkout_stays_fencing(api: httpx.AsyncClient) -> None:
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["kept"]) == (1, 1)
    denied = await api.post(f"/v1/bookings/{bids[0]}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert denied.status_code == 409, denied.text[:200]


async def test_expired_checkout_frees_the_claim(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_processor() -> object:
        class Processor:
            name = "dev"

            async def lookup_checkout(self, session_id: str, payment_id: str) -> dict:
                return {"state": "expired"}

        return Processor()

    monkeypatch.setattr(settlement_svc, "get_processor", fake_processor)
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["expired"]) == (1, 1)
    reopened = await api.post(f"/v1/bookings/{bids[0]}/checkout", headers=await on_the_phone(parent), json={})
    assert reopened.status_code == 200, reopened.text[:200]
    again = await settlement_svc.recover_stale_checkouts(_db.db)
    assert again["checked"] == 0


async def test_succeeded_checkout_pays_the_booking(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_processor() -> object:
        class Processor:
            name = "dev"

            async def lookup_checkout(self, session_id: str, payment_id: str) -> dict:
                return {"state": "completed", "paymentIntentId": "pi_recovered", "card": None}

            async def capture_payment(self, payment_intent_id: str, payment_id: str) -> None:
                return None

        return Processor()

    monkeypatch.setattr(settlement_svc, "get_processor", fake_processor)
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["completed"]) == (1, 1)
    [row] = await _db.db.query("SELECT payment_status AS status FROM bookings WHERE id = $1", [bids[0]])
    assert row["status"] == "paid"


async def test_expired_order_page_frees_every_member(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_processor() -> object:
        class Processor:
            name = "dev"

            async def lookup_checkout(self, session_id: str, payment_id: str) -> dict:
                return {"state": "expired"}

        return Processor()

    monkeypatch.setattr(settlement_svc, "get_processor", fake_processor)
    _, parent, bids = await _pending_checkout(api, kids=2)
    await _age(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert tally["expired"] == 1
    mine = await on_the_phone(parent)
    for bid in bids:
        reopened = await api.post(f"/v1/bookings/{bid}/checkout", headers=mine, json={})
        assert reopened.status_code == 200, reopened.text[:200]
