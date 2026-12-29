from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.money import camp_order, lesson_order, money_world


async def _pending_count(order_id: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'", [order_id])
    return row["n"]


async def test_whole_order_claim_opens_no_card_page(api: httpx.AsyncClient) -> None:
    _, _, dave, _event, _option, order_id, ids = await camp_order(api)
    mine = await on_the_phone(dave)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    before = await money_world()
    page = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(page)[0:3] == (409, "conflict", "claim_pending"), page.text[:200]
    one = await api.post(f"/v1/registrations/{ids[1]}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(one)[0:3] == (409, "conflict", "claim_pending"), one.text[:200]
    assert await money_world() == before


async def test_paid_card_order_refuses_switch_and_claim(api: httpx.AsyncClient) -> None:
    _, _, dave, order_id, ids = await lesson_order(api, method="card", card_timing="at_booking")
    mine = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{ids[0]}/checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert link.status_code == 200, link.text[:200]
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    paid = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE order_id = $1 ORDER BY id", [order_id])
    assert [r["p"] for r in paid] == ["paid", "paid"]
    before = await money_world()
    switch = await api.put(f"/v1/bookings/{ids[0]}/pay-method", headers=mine, json={"method": "venmo"})
    assert refusal(switch)[2] == "nothing_owed", switch.text[:200]
    claim = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert refusal(claim)[2] == "nothing_owed", claim.text[:200]
    page = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(page)[2] == "nothing_owed", page.text[:200]
    assert await money_world() == before


async def test_paid_camp_order_refuses_page_and_claim(api: httpx.AsyncClient) -> None:
    _, _, dave, _event, _option, order_id, _ids = await camp_order(api)
    mine = await on_the_phone(dave)
    link = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    paid = await _db.db.query("SELECT payment_status AS p FROM event_registrations WHERE order_id = $1 ORDER BY id", [order_id])
    assert [r["p"] for r in paid] == ["paid", "paid"]
    before = await money_world()
    again = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(again)[2] == "nothing_owed", again.text[:200]
    claim = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert refusal(claim)[2] == "nothing_owed", claim.text[:200]
    assert await money_world() == before


async def test_pay_later_keeps_kid_page_despite_sibling_claim(api: httpx.AsyncClient) -> None:
    _, _, dave, order_id, ids = await lesson_order(api)
    mine = await on_the_phone(dave)
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session' WHERE order_id = $1", [order_id])
    await _db.db.query("UPDATE bookings SET payment_status = 'failed' WHERE id = $1", [ids[0]])
    await _db.db.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 4000 WHERE id = $1", [ids[1]])
    page = await api.post(f"/v1/bookings/{ids[0]}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert page.status_code == 200, page.text[:200]
    assert "checkout" in page.json()["checkoutUrl"]
    [row] = await _db.db.query("SELECT booking_id AS b FROM payments WHERE status = 'pending' AND mode = 'checkout'")
    assert row["b"] == ids[0]


async def test_credit_booking_out_but_cash_keeps_page(api: httpx.AsyncClient) -> None:
    teacher, coach, dave, order_id, ids = await lesson_order(api, credits=True)
    mine = await on_the_phone(dave)
    pack = await api.post(
        "/v1/coach/packages",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"name": "1 group", "credits": 1, "priceCents": 5000, "durationMinutes": 60, "kinds": ["group"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    assert order_id and ids
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [purchase] = (await api.get("/v1/package-purchases", headers=mine)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{purchase['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert paid.status_code == 200, paid.text[:200]
    extra = await world.lesson(
        teacher, kind="group", title="Extra", capacity=4, priceCents=5000, methods=["card", "venmo"], audience="juniors", acceptsCredits=True, startTime="19:30"
    )
    session = {"id": await people.session_id(extra["offering"]["id"])}
    [kid] = await _db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 LIMIT 1", [dave["userId"]])
    credit = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [kid["id"]], "useCredit": True}
    )
    assert credit.json()["booking"]["paymentStatus"] == "credit", credit.text[:300]
    before = await money_world()
    denied = await api.post(f"/v1/bookings/{credit.json()['booking']['id']}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(denied)[2] == "nothing_owed", denied.text[:200]
    assert await money_world() == before
    cash = await api.post(f"/v1/bookings/{ids[1]}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert "checkout" in cash.json()["checkoutUrl"], cash.text[:200]


async def test_claim_first_refuses_every_new_page(api: httpx.AsyncClient) -> None:
    _, _, dave, order_id, ids = await lesson_order(api)
    mine = await on_the_phone(dave)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    before = await money_world()
    page = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(page)[0:3] == (409, "conflict", "claim_pending"), page.text[:200]
    one = await api.post(f"/v1/bookings/{ids[0]}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(one)[0:3] == (409, "conflict", "claim_pending"), one.text[:200]
    assert await money_world() == before


async def test_page_first_blocks_claim_until_page_cancelled(api: httpx.AsyncClient) -> None:
    _, _, dave, order_id, ids = await lesson_order(api)
    mine = await on_the_phone(dave)
    first = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert "checkout" in first.json()["checkoutUrl"], first.text[:200]
    page_before = await money_world()
    blocked = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert refusal(blocked)[0:3] == (409, "conflict", "card_checkout_pending"), blocked.text[:200]
    assert await money_world() == page_before
    await _db.db.query("UPDATE payments SET status = 'canceled' WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout'", [order_id])
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [n] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE order_id = $1 AND sent_at IS NOT NULL", [order_id])
    assert n["n"] == len(ids)
    before = await money_world()
    page = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(page)[0:3] == (409, "conflict", "claim_pending"), page.text[:200]
    assert await money_world() == before


async def test_camp_claim_first_refuses_page_first_outside_guard(api: httpx.AsyncClient) -> None:
    _, _, dave, _event, _option, order_id, ids = await camp_order(api)
    mine = await on_the_phone(dave)
    first = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert "checkout" in first.json()["checkoutUrl"], first.text[:200]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    before = await money_world()
    page = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(page)[0:3] == (409, "conflict", "claim_pending"), page.text[:200]
    one = await api.post(f"/v1/registrations/{ids[0]}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert refusal(one)[0:3] == (409, "conflict", "claim_pending"), one.text[:200]
    assert await money_world() == before


async def test_paid_lesson_claims_refused_for_both_kids(api: httpx.AsyncClient) -> None:
    _, _, dave, order_id, ids = await lesson_order(api, method="card", card_timing="at_booking")
    mine = await on_the_phone(dave)
    link = await api.post(f"/v1/bookings/{ids[0]}/checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    paid = await _db.db.query("SELECT payment_status AS p FROM bookings WHERE order_id = $1 ORDER BY id", [order_id])
    assert [r["p"] for r in paid] == ["paid", "paid"]
    before = await money_world()
    for bid, method in zip(ids, ("venmo", "zelle"), strict=True):
        denied = await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": method})
        assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
        assert refusal(denied)[2] == "nothing_owed", denied.text[:200]
    assert await money_world() == before


async def test_paid_camp_claims_refused_for_both_kids(api: httpx.AsyncClient) -> None:
    _, _, dave, _event, _option, order_id, ids = await camp_order(api)
    mine = await on_the_phone(dave)
    link = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers={**mine, "Idempotency-Key": uuid4().hex})
    await people.pay_checkout(api, link.json()["checkoutUrl"])
    paid = await _db.db.query("SELECT payment_status AS p FROM event_registrations WHERE order_id = $1 ORDER BY id", [order_id])
    assert [r["p"] for r in paid] == ["paid", "paid"]
    before = await money_world()
    for rid in ids:
        denied = await api.post(f"/v1/registrations/{rid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
        assert refusal(denied)[0:2] == (409, "conflict"), denied.text[:200]
        assert refusal(denied)[2] == "nothing_owed", denied.text[:200]
    assert await money_world() == before
