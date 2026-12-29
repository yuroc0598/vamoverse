from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def _declined_order(api: httpx.AsyncClient) -> tuple[dict, str, str, str]:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(
        teacher,
        title="Junior Clinic",
        kind="group",
        capacity=4,
        audience="juniors",
        methods=["venmo", "card"],
        cardTiming="at_booking",
        priceCents=9000,
        startDate=world.in_days(5),
    )
    session = await _people.session_id(group["offering"]["id"])
    dave = await world.player("Dave Kim")
    young = [await world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [k["id"] for k in young], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    await _people.pay_checkout(api, made.json()["checkoutUrl"])
    order = made.json()["order"]["id"]
    await _db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE order_id = $1", [order])
    retry = await api.post(f"/v1/orders/{order}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert retry.status_code == 200, retry.text[:300]
    [a, b] = [bk["id"] for bk in made.json()["bookings"]]
    return mine, order, a, b


async def _pending(order: str) -> list[dict]:
    return await _db.db.query(
        "SELECT booking_id AS id, status FROM payments WHERE order_id = $1 AND mode = 'checkout' AND purpose <> 'card_setup' ORDER BY created_at, id", [order]
    )


async def _state(booking_id: str) -> dict:
    [row] = await _db.db.query("SELECT pay_method AS m, payment_status AS s, status AS st FROM bookings WHERE id = $1", [booking_id])
    return row


async def test_change_method_closes_combined_page_and_splits_order(api: httpx.AsyncClient) -> None:
    mine, order, a, b = await _declined_order(api)
    opened = [p for p in await _pending(order) if p["status"] == "pending"]
    assert len(opened) == 2
    done = await api.put(f"/v1/bookings/{b}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["booking"]["payMethod"] == "venmo"
    assert (await _state(b))["m"] == "venmo" and (await _state(b))["s"] == "due" and (await _state(b))["st"] == "confirmed"
    assert (await _state(a))["m"] == "card" and (await _state(a))["s"] == "failed"
    assert [p for p in await _pending(order) if p["status"] == "pending"] == []
    items = (await api.get("/v1/payments/to-pay", headers=mine)).json()["items"]
    assert next(i for i in items if i.get("orderId") == order)["amountCents"] > 0
    again = await api.post(f"/v1/orders/{order}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert again.status_code == 200 and again.json()["checkoutUrl"]
    assert len([p for p in await _pending(order) if p["status"] == "pending" and p["id"] == a]) == 1


async def test_change_both_methods_leaves_nothing_open(api: httpx.AsyncClient) -> None:
    mine, order, a, b = await _declined_order(api)
    for booking_id in (b, a):
        changed = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
        assert changed.status_code == 200, changed.text[:300]
    assert (await _state(a))["m"] == "venmo" and (await _state(a))["s"] == "due"
    assert (await _state(b))["m"] == "venmo" and (await _state(b))["s"] == "due"
    assert [p for p in await _pending(order) if p["status"] == "pending"] == []


async def test_change_cancels_open_payments_locally(api: httpx.AsyncClient) -> None:
    mine, order, _a, b = await _declined_order(api)
    assert len([p for p in await _pending(order) if p["status"] == "pending"]) == 2
    assert (await api.put(f"/v1/bookings/{b}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    rows = await _pending(order)
    assert [p for p in rows if p["status"] == "pending"] == []
    assert len([p for p in rows if p["status"] == "canceled"]) >= 2
