import httpx
import pytest

from app import jobs
from app.core import db as _db
from app.domains.settlement.service import settlement as settlement_svc
from tests.api.people import on_the_phone
from tests.stories.test_checkout_recovery import _age, _pending_checkout


async def _processor(monkeypatch: pytest.MonkeyPatch, state: str) -> None:
    async def fake_processor() -> object:
        class Processor:
            name = "dev"

            async def lookup_checkout(self, session_id: str, payment_id: str) -> dict:
                if session_id.endswith("bad"):
                    raise RuntimeError("processor down")
                return {"state": state}

        return Processor()

    monkeypatch.setattr(settlement_svc, "get_processor", fake_processor)


async def _poison(user_id: str) -> None:
    [pid] = await _db.db.query("SELECT checkout_session_id AS sid FROM payments WHERE mode = 'checkout' AND payer_user_id = $1", [user_id])
    await _db.db.query("UPDATE payments SET checkout_session_id = $2 WHERE checkout_session_id = $1", [pid["sid"], pid["sid"] + "bad"])


async def test_ambiguous_lookup_stays_fencing(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    await _processor(monkeypatch, "unknown")
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["kept"], tally["failed"]) == (1, 1, 0)
    denied = await api.post(f"/v1/bookings/{bids[0]}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert denied.status_code == 409, denied.text[:200]


async def test_failed_lookup_stays_fencing(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    await _processor(monkeypatch, "expired")
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    await _poison(parent["userId"])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["failed"]) == (1, 1)
    denied = await api.post(f"/v1/bookings/{bids[0]}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert denied.status_code == 409, denied.text[:200]


async def test_pageless_pending_payment_is_left_alone(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_processor() -> object:
        class Processor:
            name = "dev"

            async def lookup_checkout(self, session_id: str, payment_id: str) -> dict:
                raise AssertionError("must not be asked")

        return Processor()

    monkeypatch.setattr(settlement_svc, "get_processor", fake_processor)
    _, parent, bids = await _pending_checkout(api)
    await _age(parent["userId"])
    await _db.db.query("UPDATE payments SET checkout_session_id = NULL WHERE mode = 'checkout' AND payer_user_id = $1", [parent["userId"]])
    tally = await settlement_svc.recover_stale_checkouts(_db.db)
    assert (tally["checked"], tally["expired"], tally["completed"]) == (0, 0, 0)
    [row] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1", [bids[0]])
    assert row["status"] == "pending"


async def test_hourly_job_recovers_despite_one_failing_lookup(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    await _processor(monkeypatch, "expired")
    _, parent, _ = await _pending_checkout(api)
    _, parent2, _ = await _pending_checkout(api)
    await _age(parent["userId"])
    await _age(parent2["userId"])
    await _poison(parent["userId"])

    out = await jobs.JOBS["hourly"]()
    assert (out["staleCheckouts"]["failed"], out["staleCheckouts"]["expired"]) == (1, 1)
    [left] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE mode = 'checkout' AND status = 'pending'")
    assert left["n"] == 1
