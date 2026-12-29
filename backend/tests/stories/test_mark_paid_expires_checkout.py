from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def test_mark_paid_cash_expires_open_card_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    coach = await on_the_phone(teacher)
    group = await world.lesson(
        teacher,
        title="Clinic",
        capacity=4,
        priceCents=6000,
        methods=["venmo", "card", "cash"],
        cardTiming="at_booking",
        startDate=world.in_days(3),
        startTime="17:00",
    )
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    booking_id = made.json()["booking"]["id"]
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1", [booking_id])
    assert (await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id]) != []
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    ).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id]) == []


async def test_event_mark_paid_cash_expires_open_card_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    coach = await on_the_phone(teacher)
    made = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="juniors",
        methods=["card", "cash", "venmo"],
        capacity=10,
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All three days", "priceCents": 24000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]}], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    reg_id = signed.json()["registrations"][0]["id"]
    assert (await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'", [reg_id]) != []
    assert (
        await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    ).status_code == 200
    assert await _db.db.query("SELECT 1 FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg_id]) == []
