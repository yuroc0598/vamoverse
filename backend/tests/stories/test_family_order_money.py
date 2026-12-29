import re

import httpx

from app.core import db as _db
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient) -> tuple[dict, str, str]:

    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider, "no provider id"
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    start = world.in_days(20)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(await on_the_phone(teacher)),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Fall Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": world.in_days(22), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Whole week", "priceCents": 24000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(await on_the_phone(teacher)), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=keyed(await on_the_phone(teacher)))).json()["options"][0]["id"]
    return teacher, event_id, option_id


async def test_late_old_checkout_charges_only_the_kept_kid(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api)
    parent = await world.player("Dave Parent")
    juniors = await world.junior(parent, "Mia Kid", 2016), await world.junior(parent, "Leo Kid", 2017)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": "req-drop-camp-py"},
        json={"entries": [{"playerId": j["id"], "optionId": option_id} for j in juniors], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    body = signed.json()
    order_id = body["order"]["id"]
    [mia_reg, leo_reg] = body["registrations"]
    left = await api.post(f"/v1/registrations/{leo_reg['id']}/cancel", headers=keyed(await on_the_phone(parent)), json={})
    assert left.status_code == 200, left.text[:200]
    assert (await _db.db.query("SELECT 1 AS one FROM payments WHERE order_id = $1 AND status = 'pending'", [order_id])) == []
    again = await api.post(f"/v1/registrations/{mia_reg['id']}/checkout", headers=keyed(await on_the_phone(parent)), json={})
    assert again.status_code == 200, again.text[:200]
    pending = await _db.db.query(
        "SELECT registration_id AS r, amount_cents AS a, processing_fee_cents AS f FROM payments WHERE order_id = $1 AND status = 'pending'", [order_id]
    )
    assert [(p["r"], p["a"], p["f"]) for p in pending] == [(mia_reg["id"], 24000, processing_fee_cents(24000))]
    old_payment = body["checkoutUrl"].split("id=")[1]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": old_payment})
    assert await _db.db.query("SELECT id FROM payments WHERE order_id = $1 AND paid_at IS NOT NULL", [order_id]) == []
    held = await _db.db.query("SELECT status FROM event_registrations WHERE order_id = $1 ORDER BY order_position", [order_id])
    assert [r["status"] for r in held] == ["held", "cancelled"]
    notes = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.refunded'", [parent["userId"]])
    assert notes == []
    [fee] = await _db.db.query("SELECT fee_share_cents AS fee FROM event_registrations WHERE id = $1", [mia_reg["id"]])
    assert fee["fee"] == processing_fee_cents(24000)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": again.json()["checkoutUrl"].split("id=")[1]})
    refunds = await _db.db.query(
        "SELECT refund_requested_cents AS r FROM payments WHERE registration_id = $1 AND status <> 'canceled' ORDER BY paid_at", [mia_reg["id"]]
    )
    assert [p["r"] for p in refunds] == [0]
    [kept] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [mia_reg["id"]])
    assert kept["status"] == "confirmed"
    assert await _db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND paid_at IS NOT NULL", [leo_reg["id"]]) == []


async def test_two_signups_one_request_make_one_order(api: httpx.AsyncClient) -> None:
    _, event_id, option_id = await _camp(api)
    parent = await world.player("Dave Parent")
    juniors = await world.junior(parent, "Mia Kid", 2016), await world.junior(parent, "Leo Kid", 2017)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    headers = {**keyed(await on_the_phone(parent)), "Idempotency-Key": "req-one-order-py"}
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=headers,
        json={"entries": [{"playerId": j["id"], "optionId": option_id} for j in juniors], "photoConsent": True, "method": "card"},
    )
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=headers,
        json={"entries": [{"playerId": j["id"], "optionId": option_id} for j in juniors], "photoConsent": True, "method": "card"},
    )
    assert first.json()["order"]["id"] == second.json()["order"]["id"]
    [count] = await _db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE order_id = $1", [first.json()["order"]["id"]])
    assert count["n"] == 2
