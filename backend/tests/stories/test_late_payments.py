from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.payments.service import processor as _processor
from app.domains.payments.service.dev import DevProcessor
from app.domains.settlement.service.settlement import run_payment_jobs
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def _paid_series(api: httpx.AsyncClient, price: int = 4000, timing: str = "at_booking") -> tuple[dict, dict, str]:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=price, methods=["card"], cardTiming=timing)
    return teacher, await on_the_phone(teacher), await _people.session_id(group["offering"]["id"])


async def _status(bid: str) -> tuple[str, str]:
    [row] = await _db.db.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [bid])
    return row["status"], row["ps"]


async def test_expired_hold_releases_when_player_rebooked(api: httpx.AsyncClient) -> None:
    _teacher, _team, session = await _paid_series(api)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert first.status_code == 201, first.text[:300]
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [first.json()["booking"]["id"]])
    await expire_holds(_db.db)
    second = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert second.json()["booking"]["status"] == "held"
    await _people.pay_checkout(api, first.json()["checkoutUrl"])
    assert await _status(first.json()["booking"]["id"]) == ("expired", "due")
    assert await _db.db.query("SELECT status, refunded_cents AS c FROM payments WHERE booking_id = $1", [first.json()["booking"]["id"]]) == [
        {"status": "canceled", "c": 0}
    ]
    await _people.pay_checkout(api, second.json()["checkoutUrl"])
    assert await _status(second.json()["booking"]["id"]) == ("confirmed", "paid")


async def test_cancelled_hold_never_revives_on_checkout(api: httpx.AsyncClient) -> None:
    _teacher, _team, session = await _paid_series(api)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    held = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert (await api.post(f"/v1/bookings/{held.json()['booking']['id']}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await _people.pay_checkout(api, held.json()["checkoutUrl"])
    assert await _status(held.json()["booking"]["id"]) == ("cancelled", "none")
    assert await _db.db.query("SELECT status, refunded_cents AS c FROM payments WHERE booking_id = $1", [held.json()["booking"]["id"]]) == [
        {"status": "canceled", "c": 0}
    ]


async def test_waive_mid_charge_leaves_fee_owed(api: httpx.AsyncClient) -> None:

    teacher = await _money.coach(api, card=True)
    team = await on_the_phone(teacher)
    await _db.db.query("UPDATE providers SET cancel_window_hours = 168, late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=8000, methods=["card"], cardTiming="after_session")
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    booked = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    bid = booked.json()["booking"]["id"]
    await _people.pay_checkout(api, booked.json()["checkoutUrl"])
    real = DevProcessor()

    class _WaiveMidCharge(DevProcessor):
        async def charge_off_session(self, req):  # type: ignore[no-untyped-def]
            waived = await api.post(f"/v1/coach/bookings/{bid}/waive-fee", headers={**team, "Idempotency-Key": uuid4().hex}, json={})
            assert waived.status_code == 200, waived.text[:300]
            return await real.charge_off_session(req)

    before = _processor._forced
    _processor._forced = _WaiveMidCharge()
    try:
        assert (await api.post(f"/v1/bookings/{bid}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    finally:
        _processor._forced = before
    assert await _db.db.query("SELECT status, refunded_cents AS c FROM payments WHERE purpose = 'late_cancel_fee'") == []
    assert await _status(bid) == ("late_cancelled", "due")
    assert await run_payment_jobs(_db.db) == {"refunds": 0, "charges": 0}
