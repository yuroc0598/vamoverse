from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _keyed(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _camp_order(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=12)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=_keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=_keyed(coach))).is_success
    option_id = created.json()["options"][0]["id"]
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=_keyed(mine),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 201, made.text[:300]
    return coach, mine, event_id, made.json()["order"]["id"]


async def _coach_keys(api: httpx.AsyncClient, coach: dict[str, str], order_id: str) -> list[str]:
    ledger = (await api.get("/v1/money/ledger", headers=coach)).json()
    [row] = [r for r in ledger["pending"] if r.get("orderId") == order_id or r["ref"] == order_id]
    return [a["key"] for a in row.get("actions") or []]


async def test_reported_camp_order_offers_remind(api: httpx.AsyncClient) -> None:
    coach, mine, _, order_id = await _camp_order(api)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    keys = await _coach_keys(api, coach, order_id)
    assert "gotIt" in keys
    assert "remind" in keys


async def test_reported_camp_order_offers_remind_after_day_cancel(api: httpx.AsyncClient) -> None:
    coach, mine, event_id, order_id = await _camp_order(api)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=_keyed(coach), json={"reason": "rain"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    keys = await _coach_keys(api, coach, order_id)
    assert "gotIt" in keys
    assert "remind" in keys


async def test_block_strips_remind_but_keeps_got_it(api: httpx.AsyncClient) -> None:
    coach, mine, _, order_id = await _camp_order(api)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_keyed(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [coach_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    [payer] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dave Kim'")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [coach_user["id"], payer["id"]])
    keys = await _coach_keys(api, coach, order_id)
    assert "gotIt" in keys
    assert "remind" not in keys
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [coach_user["id"], payer["id"]])
    keys = await _coach_keys(api, coach, order_id)
    assert "remind" in keys


async def test_block_strips_camp_menu_remind(api: httpx.AsyncClient) -> None:
    coach, _, event_id, _ = await _camp_order(api)
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert rows and all(r["actions"]["remind"] for r in rows)
    [coach_user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    [payer] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dave Kim'")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [payer["id"], coach_user["id"]])
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert rows and all(not r["actions"]["remind"] and r["actions"]["markPaid"] for r in rows)
