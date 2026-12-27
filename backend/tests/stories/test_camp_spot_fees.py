import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers, provider


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, price_cents: int, **extra) -> tuple[str, str]:
    body: dict[str, object] = {
        "kind": "camp",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": 20,
        "locationName": "Central Park Courts",
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": extra.get("methods") or ["card"],
        "options": [{"label": "Whole camp", "priceCents": price_cents}],
    }
    if extra.get("weekdays") is not None:
        body["schedule"] = {**body["schedule"], "weekdays": extra["weekdays"]}  # type: ignore[dict-item]
    created = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _pay_order(api: httpx.AsyncClient, made: httpx.Response) -> None:
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


_SPOT_ROWS = (
    "SELECT f.fee_share_cents AS fee FROM event_spot_fees f"
    " JOIN event_registrations r ON r.id = f.registration_id JOIN event_days d ON d.id = f.day_id"
    " WHERE r.event_id = $1 ORDER BY r.order_position, r.created_at, r.id, d.starts_at, d.id"
)


async def test_281_spot_fees_frozen_at_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    rows = await db.db.query(_SPOT_ROWS, [event_id])
    assert [r["fee"] for r in rows] == [231, 231, 231, 234]


async def test_spot_fees_survive_cancelling(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah] = made.json()["registrations"][:1]
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.is_success, removed.text[:300]
    rows = await db.db.query(_SPOT_ROWS, [event_id])
    assert [r["fee"] for r in rows] == [231, 231, 231, 234]


async def test_spot_fees_split_uneven_price(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 10000, weekdays=[_weekday(9), _weekday(10), _weekday(11)])
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    rows = await db.db.query(_SPOT_ROWS, [event_id])
    assert [r["fee"] for r in rows] == [109, 109, 112]


async def test_no_spot_fees_without_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)], methods=["venmo"])
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    reg_id = made.json()["registration"]["id"]
    got_it = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]
    rows = await db.db.query(_SPOT_ROWS, [event_id])
    assert rows == []


async def _paid_281(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str, str, str]:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    assert made.json()["order"]["totalCents"] == 30927
    [noah, leo] = made.json()["registrations"]
    [d1, d2] = [r["id"] for r in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])]
    return coach, parent, event_id, noah["id"], leo["id"], d1, d2


async def test_281_refunds_read_stored_shares_coach_first(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, _event_id, noah, leo, d1, d2 = await _paid_281(api)
    r1 = await api.post(f"/v1/host/registrations/{noah}/days/{d1}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert r1.json()["refundedCents"] == 7731, r1.text[:200]
    c1 = await api.post(f"/v1/registrations/{noah}/days/{d2}/cancel", headers=keyed(parent))
    assert c1.json()["refundedCents"] == 7731, c1.text[:200]
    r2 = await api.post(f"/v1/host/registrations/{leo}/days/{d1}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert r2.json()["refundedCents"] == 7731, r2.text[:200]
    c2 = await api.post(f"/v1/registrations/{leo}/days/{d2}/cancel", headers=keyed(parent))
    assert c2.json()["refundedCents"] == 7734, c2.text[:200]


async def test_281_refunds_read_stored_shares_family_first(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, _event_id, noah, leo, d1, d2 = await _paid_281(api)
    c1 = await api.post(f"/v1/registrations/{leo}/days/{d2}/cancel", headers=keyed(parent))
    assert c1.json()["refundedCents"] == 7734, c1.text[:200]
    r1 = await api.post(f"/v1/host/registrations/{noah}/days/{d1}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert r1.json()["refundedCents"] == 7731, r1.text[:200]
    c2 = await api.post(f"/v1/registrations/{noah}/days/{d2}/cancel", headers=keyed(parent))
    assert c2.json()["refundedCents"] == 7731, c2.text[:200]
    r2 = await api.post(f"/v1/host/registrations/{leo}/days/{d1}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert r2.json()["refundedCents"] == 7731, r2.text[:200]


async def test_281_order_payments_carry_day_fee_sums(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    pays = await db.db.query(
        "SELECT p.processing_fee_cents AS fee FROM payments p JOIN event_registrations r ON r.id = p.registration_id"
        " WHERE r.event_id = $1 ORDER BY r.order_position, r.created_at, r.id",
        [event_id],
    )
    assert [p["fee"] for p in pays] == [462, 465]
    sums = await db.db.query(
        "SELECT r.id, COALESCE(sum(f.fee_share_cents), 0)::int AS fee FROM event_registrations r"
        " LEFT JOIN event_spot_fees f ON f.registration_id = r.id WHERE r.event_id = $1"
        " GROUP BY r.id, r.order_position, r.created_at ORDER BY r.order_position, r.created_at, r.id",
        [event_id],
    )
    assert [p["fee"] for p in pays] == [s["fee"] for s in sums]
