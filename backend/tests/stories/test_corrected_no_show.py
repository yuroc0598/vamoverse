from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(p):
    return {**p, "Idempotency-Key": uuid4().hex}


async def _setup(api, fee=50):
    alex = await world.coach("Alex Probe")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified', no_show_fee_pct = $2 WHERE id = $1",
        [alex["providerId"], fee],
    )
    made = await world.lesson(
        alex, title="Cardio", kind="group", audience="all", capacity=6, priceCents=3000, methods=["venmo", "cash"], startDate=world.in_days(3)
    )
    sid = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]]))[0]["id"]
    maya = await world.player("Maya Probe")
    mine, coach = await on_the_phone(maya), await on_the_phone(alex)
    b = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": sid, "method": "venmo"})
    assert b.status_code == 201, b.text[:300]
    bid = b.json()["bookings"][0]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [sid])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = $2 WHERE id = $1", [bid, fee])
    return coach, mine, bid


async def _look(bid):
    [r] = await db.db.query(
        "SELECT status, payment_status AS pay, price_cents AS price, balance_due_cents AS bal, sent_cents AS sent FROM bookings WHERE id = $1", [bid]
    )
    rc = await db.db.query("SELECT amount_cents AS a, method FROM outside_receipts WHERE booking_id = $1 ORDER BY 1", [bid])
    return dict(r), [(x["a"], x["method"]) for x in rc]


async def test_fee_confirmed_then_corrected(api: httpx.AsyncClient) -> None:
    coach, mine, bid = await _setup(api)
    missed = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "no_show"})
    assert missed.is_success, missed.text[:200]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.is_success, sent.text[:200]
    p = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    state, receipts = await _look(bid)
    assert p.status_code == 200, p.text[:200]
    assert (state["pay"], receipts) == ("paid_external", [(1500, "venmo")])
    c = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "attended"})
    state, receipts = await _look(bid)
    assert c.status_code == 200, c.text[:200]
    assert (state["status"], state["pay"], state["bal"], receipts) == ("attended", "due", 1500, [(1500, "venmo")])


async def test_reported_then_corrected(api: httpx.AsyncClient) -> None:
    coach, mine, bid = await _setup(api)
    await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "no_show"})
    await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    c = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": "attended"})
    state, receipts = await _look(bid)
    assert c.status_code == 200, c.text[:200]
    assert (state["status"], state["pay"], state["price"], state["sent"], receipts) == ("attended", "due", 3000, 1500, [])
