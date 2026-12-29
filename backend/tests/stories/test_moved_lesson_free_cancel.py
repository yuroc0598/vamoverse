from __future__ import annotations

import re
from typing import Any
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people

FREE = "Coach moved this lesson, so cancelling is free."


async def _paid_card_lesson(api: httpx.AsyncClient, method: str = "card", **changes: Any) -> tuple[dict, dict, dict, str, str]:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    changes.pop("methods", None)
    changes.pop("priceCents", None)
    group = await world.lesson(teacher, priceCents=4000, methods=[method], cardTiming="at_booking", capacity=4, **changes)
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method=method)
    if method == "card":
        await people.pay_checkout(api, made["checkoutUrl"])
    return teacher, coach, maya, session["id"], made["booking"]["id"]


async def _moved_soon(api: httpx.AsyncClient, coach: dict, session_id: str) -> None:
    await _db.db.query(
        "UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1",
        [(await _db.db.query("SELECT provider_id AS id FROM sessions WHERE id = $1", [session_id]))[0]["id"]],
    )
    moved = await api.post(
        f"/v1/coach/sessions/{session_id}/move", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"date": world.in_days(5), "startTime": "07:00"}
    )
    assert moved.status_code == 200, moved.text[:300]
    await people.soon(session_id)


async def test_card_paid_at_booking_refunded_in_full(api: httpx.AsyncClient) -> None:
    _teacher, coach, maya, session_id, booking_id = await _paid_card_lesson(api)
    await _moved_soon(api, coach, session_id)
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))).json()
    assert detail["cancelTerms"]["summary"].startswith(FREE)
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert done.json()["summary"] == f"{FREE} Full refund: $41.51 back to your card."
    [status] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert status["status"] == "cancelled"
    [payment] = await _db.db.query(
        "SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking_id]
    )
    assert (payment["r"], payment["f"]) == (4000, 151)


async def test_card_after_lesson_moved_no_late_fee(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    group = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["card"], cardTiming="after_session")
    session = {"id": await people.session_id(group["offering"]["id"])}
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, session["id"], method="card")
    booking_id = made["booking"]["id"]
    await _moved_soon(api, coach, session["id"])
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert done.json()["summary"] == f"{FREE} No charge."
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee'", [booking_id]) == []


async def test_day_before_charge_stopped_by_move(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    _teacher = await people.teacher("Coach Alex")
    assert (await api.post("/v1/coach/payouts/refresh", headers=coach)).status_code == 200
    provider = (await api.post("/v1/coach/payouts/connect", headers=coach)).text
    found = re.search(r"id=(pro_[0-9a-f]+)", provider)
    assert found
    await api.post("/api/dev/simulate", json={"action": "connect", "id": found[1]})
    dave = await world.player("Dave Kim")
    leo = await world.junior(dave, "Leo Kim", 2014)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [leo["id"]])
    page = await api.get("/v1/coach/invite-page", headers=coach)
    assert page.status_code == 200, page.text[:200]
    match = re.search(r"invite=([0-9a-f]+)", page.json()["inviteUrl"])
    assert match
    joined = await api.post(
        "/v1/me/coaches", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"code": match.group(1), "playerId": leo["id"]}
    )
    assert joined.status_code == 201, joined.text[:300]
    created = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card"],
            "cardTiming": "at_booking",
            "startDate": world.in_days(4),
            "startTime": "19:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(world.in_days(4))],
            "holidays": "keep",
            "forPlayerId": leo["id"],
        },
    )
    assert created.status_code == 201, created.text[:300]
    [first] = await _db.db.query(
        "SELECT b.id, b.session_id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1",
        [created.json()["offering"]["id"]],
    )
    accepted = await api.post(
        f"/v1/bookings/{first['id']}/accept-invite",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"allInSeries": True, "method": "card"},
    )
    assert accepted.status_code == 200, accepted.text[:300]
    await _moved_soon(api, coach, first["session_id"])
    await _db.db.query("UPDATE bookings SET payment_status = 'charging' WHERE id = $1", [first["id"]])
    gone = await api.post(f"/v1/bookings/{first['id']}/cancel", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    [status] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [first["id"]])
    assert status["status"] == "cancelled"
    [payment] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND purpose = 'card_setup'", [first["id"]])
    assert payment["status"] == "canceled"
    assert await _db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee'", [first["id"]]) == []


async def test_venmo_got_goes_to_money(api: httpx.AsyncClient) -> None:
    _teacher, coach, maya, session_id, booking_id = await _paid_card_lesson(api, method="venmo", methods=["venmo"], priceCents=4000)
    assert (await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await _moved_soon(api, coach, session_id)
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    [status] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert status["status"] == "cancelled"
    [due] = await _db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1", [booking_id])
    assert due["cents"] == 4000
