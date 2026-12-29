from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.payments.service import processor as _processor
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money as _money
from tests.stories import people as _people


async def _open_page(api: httpx.AsyncClient, methods: list[str] | None = None) -> tuple[dict, str]:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(
        teacher,
        title="Clinic",
        capacity=4,
        priceCents=6000,
        methods=methods or ["venmo", "card"],
        cardTiming="at_booking",
        startDate=world.in_days(3),
        startTime="17:00",
    )
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1", [booking_id])
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert link.status_code == 200, link.text[:300]
    [page] = await _db.db.query(
        "SELECT checkout_session_id AS id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id]
    )
    assert page["id"]
    return mine, booking_id


async def test_change_closes_open_card_page(api: httpx.AsyncClient) -> None:
    mine, booking_id = await _open_page(api)
    done = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert done.status_code == 200, done.text[:300]
    assert (done.json()["booking"]["payMethod"], done.json()["booking"]["paymentStatus"]) == ("venmo", "due")
    assert [p["status"] for p in await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 ORDER BY created_at", [booking_id])] == ["canceled"]
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id]) == []


async def test_refused_change_leaves_page_alone(api: httpx.AsyncClient) -> None:
    mine, booking_id = await _open_page(api)
    denied = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "zelle"})
    assert refusal(denied)[2] == "method_not_offered", denied.text[:300]
    assert [p["status"] for p in await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 ORDER BY created_at", [booking_id])] == ["pending"]
    assert (await _db.db.query("SELECT pay_method AS m FROM bookings WHERE id = $1", [booking_id]))[0]["m"] == "card"


async def test_change_closes_second_page_too(api: httpx.AsyncClient) -> None:
    mine, booking_id = await _open_page(api)
    assert (await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    pages = await _db.db.query(
        "SELECT checkout_session_id AS id FROM payments WHERE booking_id = $1 AND status = 'pending' AND checkout_session_id IS NOT NULL", [booking_id]
    )
    assert len(pages) > 0
    assert (
        await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id]) == []


async def test_change_survives_processor_expire_failure(api: httpx.AsyncClient) -> None:

    mine, booking_id = await _open_page(api)

    class _Down:
        name = "down"

        async def expire_checkout(self, session_id: str) -> None:
            raise RuntimeError("processor down")

    before = _processor._forced
    _processor._forced = _Down()  # type: ignore[assignment]
    try:
        done = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    finally:
        _processor._forced = before
    assert done.status_code == 200, done.text[:300]
    assert (done.json()["booking"]["payMethod"], done.json()["booking"]["paymentStatus"]) == ("venmo", "due")
    assert [p["status"] for p in await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 ORDER BY created_at", [booking_id])] == ["canceled"]
    assert (await _db.db.query("SELECT pay_method AS m FROM bookings WHERE id = $1", [booking_id]))[0]["m"] == "venmo"
