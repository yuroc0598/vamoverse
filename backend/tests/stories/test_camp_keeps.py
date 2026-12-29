from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, methods: list[str]) -> tuple[dict, dict, dict, str, str]:
    teacher, headers, maya, event_id, _option, reg_id = await money.camp_world(api, methods=methods)
    return teacher, headers, maya, event_id, reg_id


async def _kept(api: httpx.AsyncClient, headers: dict) -> tuple[int, int, int]:
    summary = (await api.get("/v1/coach/money/summary", headers=keyed(headers))).json()
    return summary["collectedCents"], summary["refundedCents"], summary["collectedCents"] - summary["refundedCents"]


async def _day_ids(event_id: str) -> list[str]:
    return [r["id"] for r in await _db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [event_id])]


async def test_camp_cash_day_cancelled_keeps_two_days(api: httpx.AsyncClient) -> None:
    _teacher, headers, _maya, event_id, reg_id = await _camp(api, ["cash"])
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(headers), json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    [before] = await _db.db.query("SELECT amount_cents AS a FROM outside_receipts")
    days = await _day_ids(event_id)
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{days[-1]}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    sent = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers=keyed(headers), json={})
    assert sent.status_code == 200, sent.text[:200]
    assert await _kept(api, headers) == (40000, 10000, 30000)
    [after] = await _db.db.query("SELECT amount_cents AS a FROM outside_receipts")
    assert after == before


async def test_camp_sent_cancelled_before_paid_keeps_nothing(api: httpx.AsyncClient) -> None:
    teacher, headers, maya, event_id, reg_id = await _camp(api, ["venmo"])
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    assert (await _kept(api, headers))[0] == 0
    assert await money.answer_checks(api, headers) > 0
    back = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers=keyed(headers), json={})
    assert back.status_code == 200, back.text[:200]
    assert await _kept(api, headers) == (40000, 40000, 0)
    _ = teacher


async def test_not_received_undoes_claimed_camp_receipt(api: httpx.AsyncClient) -> None:
    _teacher, headers, maya, event_id, reg_id = await _camp(api, ["venmo", "cash"])
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    days = await _day_ids(event_id)
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{days[0]}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert (await _kept(api, headers))[0] == 0
    await _db.db.query(
        "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1",
        [reg_id],
    )
    assert await _kept(api, headers) == (0, 0, 0)
    [total] = await _db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts")
    assert total["n"] == 0
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(headers), json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    assert await _kept(api, headers) == (30000, 0, 30000)


async def test_camp_refund_row_links_the_event(api: httpx.AsyncClient) -> None:
    teacher, headers, _maya, event_id, reg_id = await _camp(api, ["cash"])
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(headers), json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    days = await _day_ids(event_id)
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{days[-1]}/cancel", headers=keyed(headers), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    sent = await api.post(f"/v1/host/registrations/{reg_id}/refund-sent", headers=keyed(headers), json={})
    assert sent.status_code == 200, sent.text[:200]
    page = await money.read(api, teacher)
    rows = [r for month in page["completed"] for r in month["rows"] if (r.get("id") or "").startswith("directRefund:")]
    assert len(rows) == 1
    assert rows[0]["destination"]["kind"] == "event"
    assert rows[0]["destination"]["path"].startswith(f"/events/{event_id}")
    assert rows[0]["amountCents"] == -10000


async def test_dropped_member_refunded_rest_confirmed(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(
        teacher,
        methods=["card"],
        audience="juniors",
        schedule={"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 24000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    young = [await _world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET tier = 'green_ball', ntrp = 3.0 WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in young], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    regs = signed.json()["registrations"]
    order_id = signed.json()["order"]["id"]
    [mia_reg, leo_reg] = [r["id"] for r in regs]
    checkout = await api.post(f"/v1/registrations/{mia_reg}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    await _people.pay_checkout(api, checkout.json()["checkoutUrl"])
    removed = await api.post(f"/v1/host/registrations/{leo_reg}/remove", headers=keyed(await on_the_phone(teacher)), json={"refund": "policy"})
    assert removed.status_code == 200, removed.text[:300]
    states = await _db.db.query("SELECT id, status FROM event_registrations WHERE order_id = $1", [order_id])
    assert {s["id"]: s["status"] for s in states} == {mia_reg: "confirmed", leo_reg: "cancelled"}
    refunds = await _db.db.query(
        "SELECT registration_id AS r, refund_requested_cents AS x FROM payments WHERE order_id = $1 AND refund_requested_cents > 0",
        [order_id],
    )
    assert [r["r"] for r in refunds] == [leo_reg]
    notes = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.removed'", [dave["userId"]])
    assert len(notes) == 1
    assert notes[0]["title"] == "Leo Kim was removed from Summer Camp"
    assert notes[0]["body"].startswith("$") and notes[0]["body"].endswith("is on its way back to you.")
    _ = teacher


async def test_dropped_whole_order_refunded(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(
        teacher,
        methods=["card"],
        audience="juniors",
        schedule={"startDate": _world.in_days(10), "endDate": _world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 24000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY price_cents DESC LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    young = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in young:
        await _db.db.query("UPDATE players SET tier = 'green_ball', ntrp = 3.0 WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in young], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    regs = signed.json()["registrations"]
    order_id = signed.json()["order"]["id"]
    [mia_reg, leo_reg] = [r["id"] for r in regs]
    checkout = await api.post(f"/v1/registrations/{mia_reg}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    await _people.pay_checkout(api, checkout.json()["checkoutUrl"])
    for reg_id in (mia_reg, leo_reg):
        removed = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers=keyed(await on_the_phone(teacher)), json={"refund": "policy"})
        assert removed.status_code == 200, removed.text[:300]
    refunds = await _db.db.query("SELECT registration_id AS r, refund_requested_cents AS x FROM payments WHERE order_id = $1", [order_id])
    assert sorted(r["r"] for r in refunds) == sorted([mia_reg, leo_reg])
    assert all(r["x"] > 0 for r in refunds)
    notices = await _db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1 AND kind = 'event.removed'", [dave["userId"]])
    assert len(notices) == 2
    assert {n["title"] for n in notices} == {"Mia Kim was removed from Summer Camp", "Leo Kim was removed from Summer Camp"}
    assert all(n["body"].startswith("$") and n["body"].endswith("is on its way back to you.") for n in notices)


async def test_change_pay_method_to_unoffered_refused(api: httpx.AsyncClient) -> None:

    _teacher, headers, _maya, _event, _option, reg_id = await money.camp_world(api, methods=["venmo"])
    marked = await api.post(
        f"/v1/host/registrations/{reg_id}/mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"method": "venmo"},
    )
    assert marked.status_code == 200, marked.text[:200]
    denied = await api.post(
        f"/v1/host/registrations/{reg_id}/change-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"method": "cash"},
    )
    assert denied.status_code == 400
    assert denied.json()["error"]["details"]["reason"] == "method_not_accepted"
    undone = await api.post(
        f"/v1/host/registrations/{reg_id}/undo-mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert undone.status_code == 200, undone.text[:200]
    again = await api.post(
        f"/v1/host/registrations/{reg_id}/undo-mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert again.status_code == 409
    assert again.json()["error"]["details"]["reason"] == "undo_blocked"
    never_paid = await api.post(
        f"/v1/host/registrations/{reg_id}/undo-mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert never_paid.status_code == 409
    assert never_paid.json()["error"]["details"]["reason"] == "undo_blocked"
    marked2 = await api.post(
        f"/v1/host/registrations/{reg_id}/mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"method": "venmo"},
    )
    assert marked2.status_code == 200, marked2.text[:200]
    cancelled = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers={**keyed(headers), "Idempotency-Key": uuid4().hex}, json={"refund": "policy"})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    stale = await api.post(
        f"/v1/host/registrations/{reg_id}/undo-mark-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["details"]["reason"] == "undo_blocked"
    after_undo = await api.post(
        f"/v1/host/registrations/{reg_id}/change-paid",
        headers={**keyed(headers), "Idempotency-Key": uuid4().hex},
        json={"method": "venmo"},
    )
    assert after_undo.status_code == 409
    assert after_undo.json()["error"]["details"]["reason"] == "money_going_back"
