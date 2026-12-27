import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _camp(api: httpx.AsyncClient, coach: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(8), "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(5), _weekday(8)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def test_unpaid_bill_parts_split_days_and_kept_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach)
    [first_day, second_day] = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first_day}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.status_code == 200, removed.text[:300]
    cancel_noah = await api.post(f"/v1/registrations/{noah['id']}/days/{second_day}/cancel", headers=keyed(parent))
    assert cancel_noah.is_success, cancel_noah.text[:300]
    cancel_leo = await api.post(f"/v1/registrations/{leo['id']}/days/{second_day}/cancel", headers=keyed(parent))
    assert cancel_leo.is_success, cancel_leo.text[:300]
    assert cancel_leo.json()["priceAfterCents"] == 11250
    detail = await api.get(f"/v1/registrations/{leo['id']}", headers=parent)
    assert detail.is_success, detail.text[:300]
    parts = detail.json()["parts"]
    assert [(p["child"], p["amountCents"], p["lateFeeCents"]) for p in parts] == [("Leo Kim", 7500, 0), ("Leo Kim", 0, 3750)]
    assert all(p["day"] and p["dayId"] for p in parts)
    assert sum(p["amountCents"] + p["lateFeeCents"] for p in parts) == 11250
    assert detail.json()["perDayCents"] == 7500
    terms = detail.json()["cancelTerms"]
    assert terms["lateRefundPct"] == 50
    assert terms["freeUntil"] is not None


async def test_uniform_bill_parts_cover_every_day(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    detail = await api.get(f"/v1/registrations/{made.json()['registration']['id']}", headers=parent)
    assert detail.is_success, detail.text[:300]
    parts = detail.json()["parts"]
    assert [(p["amountCents"], p["lateFeeCents"]) for p in parts] == [(7500, 0), (7500, 0)]
    assert detail.json()["perDayCents"] == 7500


async def test_parts_match_refunds_after_reprice(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach)
    [first_day, second_day] = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"pricing": {"mode": "full", "priceCents": 17500}})
    assert edited.is_success, edited.text[:300]
    [row] = await db.db.query("SELECT price_cents AS price FROM event_registrations WHERE id = $1", [noah["id"]])
    assert row["price"] == 17500
    reopened = await api.post(f"/v1/registrations/{noah['id']}/checkout", headers=keyed(parent))
    assert reopened.is_success, reopened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", reopened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    previewed = await api.post(f"/v1/host/registrations/{noah['id']}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [first_day]})
    assert previewed.is_success, previewed.text[:300]
    removed = await api.post(
        f"/v1/host/registrations/{noah['id']}/days/takeoff",
        headers=keyed(coach),
        json={"dayIds": [first_day], "version": previewed.json()["version"], "reasonKey": "sick"},
    )
    assert removed.status_code == 200, removed.text[:300]
    detail = await api.get(f"/v1/registrations/{noah['id']}", headers=parent)
    assert detail.is_success, detail.text[:300]
    mine = [p for p in detail.json()["parts"] if p["child"] == "Noah Kim"]
    assert len(mine) == 1
    assert mine[0]["lateFeeCents"] == 0
    assert mine[0]["cardFeeCents"] is not None
    [bill] = await db.db.query("SELECT price_cents AS price FROM event_registrations WHERE id = $1", [noah["id"]])
    assert mine[0]["amountCents"] == bill["price"]
    previewed2 = await api.post(f"/v1/host/registrations/{noah['id']}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [second_day]})
    assert previewed2.is_success, previewed2.text[:300]
    second = await api.post(
        f"/v1/host/registrations/{noah['id']}/days/takeoff",
        headers=keyed(coach),
        json={"dayIds": [second_day], "version": previewed2.json()["version"], "reasonKey": "sick"},
    )
    assert second.is_success, second.text[:300]
    assert second.json()["results"][0]["refundedCents"] == mine[0]["amountCents"] + mine[0]["cardFeeCents"]
