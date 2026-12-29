from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str, str]:
    teacher = await _money.coach(api)
    coach = await on_the_phone(teacher)
    group = await world.lesson(teacher, title="Private", kind="private", capacity=1, audience="all", methods=["venmo"], priceCents=6000)
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    tid = (await api.post("/v1/threads", headers=mine, json={"providerId": teacher["providerId"]})).json()["threadId"]
    return teacher, coach, maya, mine, made.json()["booking"]["id"], tid


async def _ledger(api: httpx.AsyncClient, headers: dict) -> dict:
    seen = await api.get("/v1/money/ledger", headers=headers, params={"timezone": "America/Los_Angeles"})
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_sent_then_cancelled_chat_resolves_and_claim_stays_on_money(api: httpx.AsyncClient) -> None:
    _teacher, coach, _maya, mine, booking_id, tid = await _world(api)
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    sent = [
        m for m in (await api.get(f"/v1/threads/{tid}/messages", headers=coach)).json()["messages"] if (m.get("update") or {}).get("kind") == "payment_sent"
    ]
    assert len(sent) == 1
    assert sent[0]["update"]["action"] == {"label": "View payment", "path": "/money"}
    assert sent[0]["update"]["secondAction"] is None
    payer = (await _ledger(api, mine))["pending"]
    assert len(payer) == 1
    assert (payer[0]["kind"], payer[0]["ref"], payer[0]["side"], payer[0]["state"], payer[0]["amountCents"]) == ("booking", booking_id, "pay", "sent", -6000)
    assert payer[0]["actions"] == []
    assert payer[0]["label"] == "You paid $60 · waiting for Alex"
    assert payer[0]["destination"] == {"kind": "lesson", "path": f"/b/{booking_id}"}
    coach_ledger = await _ledger(api, coach)
    assert [r for m in coach_ledger["completed"] for r in m["rows"]] == []
    [claim_row] = coach_ledger["pending"]
    assert (claim_row["kind"], claim_row["ref"], claim_row["side"], claim_row["state"], claim_row["amountCents"]) == (
        "booking",
        booking_id,
        "receive",
        "sent",
        6000,
    )
    assert [action["key"] for action in claim_row["actions"]] == ["gotIt", "notReceived"]
    assert [action["command"] for action in claim_row["actions"]] == ["money.claimAnswer", "money.claimAnswer"]


async def test_paid_then_cancelled_refund_nets_to_zero(api: httpx.AsyncClient) -> None:
    _teacher, coach, _maya, mine, booking_id, _tid = await _world(api)
    [session] = await _db.db.query("SELECT session_id AS id FROM bookings WHERE id = $1", [booking_id])
    assert (
        await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert (
        await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    assert (
        await api.post(f"/v1/coach/sessions/{session['id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": "rain"})
    ).status_code == 200
    [due] = await _db.db.query("SELECT amount_cents AS cents, sent_at AS sent FROM refunds_due WHERE booking_id = $1", [booking_id])
    assert (due["cents"], due["sent"]) == (6000, None)
    maya_rows = [r for m in (await _ledger(api, mine))["completed"] for r in m["rows"]]
    assert [(r["kind"], r["side"], r["state"], r["amountCents"], r["label"]) for r in maya_rows] == [("booking", "pay", "paid", -6000, "Paid by Venmo")]
    coach_ledger = await _ledger(api, coach)
    assert [(r["kind"], r["side"], r["state"], r["amountCents"], r["label"]) for r in [r for m in coach_ledger["completed"] for r in m["rows"]]] == [
        ("booking", "receive", "paid", 6000, "Received")
    ]
    assert [(r["kind"], r["side"], r["state"], r["amountCents"]) for r in coach_ledger["pending"]] == [("booking", "receive", "due", -6000)]
    assert (await api.post(f"/v1/coach/bookings/{booking_id}/refund-sent", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    after = await _ledger(api, mine)
    assert [(r["kind"], r["side"], r["state"], r["amountCents"]) for r in [r for m in after["completed"] for r in m["rows"]]] == [
        ("booking", "pay", "paid", -6000)
    ]
    assert [(r["kind"], r["side"], r["state"], r["amountCents"], r["label"]) for r in after["pending"]] == [("booking", "pay", "sent", 6000, "Alex sent $60")]
    coach_after = await _ledger(api, coach)
    assert coach_after["pending"] == []
    assert [(r["kind"], r["side"], r["state"], r["amountCents"]) for r in [r for m in coach_after["completed"] for r in m["rows"]]] == [
        ("booking", "receive", "refunded", -6000),
        ("booking", "receive", "paid", 6000),
    ]
