import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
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


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], days: list[int], *, price: int = 15000, methods: list[str] | None = None) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(days[0]),
                "endDate": _in(days[-1]),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(d) for d in days],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods or ["card"],
            "pricing": {"mode": "full", "priceCents": price},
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


async def _order_signup(
    api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str, method: str = "card"
) -> tuple[str, str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    return noah["id"], leo["id"]


async def _price_of(reg_id: str) -> int:
    [row] = await db.db.query("SELECT price_cents AS price FROM event_registrations WHERE id = $1", [reg_id])
    return row["price"]


async def test_reviewer4_coach_day_cancel_keeps_half_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = (await _day_ids(event_id))[:1]
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{first}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    c = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    c2 = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    pid = re.search(r"id=(pay_[0-9a-f]+)", c2.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pid})
    [pay] = await db.db.query("SELECT count(*)::int AS n, COALESCE(sum(amount_cents),0)::int AS a FROM payments WHERE status = 'succeeded'")
    assert (pay["n"], pay["a"]) == (2, 15000), (pay["n"], pay["a"])
    assert c.json().get("repriced") is None


async def test_solo_coach_day_cancel_keeps_half_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    [reg] = made.json()["registrations"]
    [first] = (await _day_ids(event_id))[:1]
    assert (await api.post(f"/v1/host/events/{event_id}/days/{first}/cancel", headers=keyed(coach), json={"reason": "rain"})).is_success
    assert await _price_of(reg["id"]) == 7500
    opened = await api.post(f"/v1/registrations/{reg['id']}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is None
    assert await _price_of(reg["id"]) == 7500


async def test_family_day_cancel_keeps_reduced_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [10, 12])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = (await _day_ids(event_id))[:1]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": first, "playerIds": [noah_id, leo_id]})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": first, "playerIds": [noah_id, leo_id], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    assert await _price_of(noah) == 7500
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is None
    assert await _price_of(noah) == 7500


async def test_taken_off_day_keeps_reduced_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    [reg] = made.json()["registrations"]
    [first] = (await _day_ids(event_id))[:1]
    took = await api.post(f"/v1/host/registrations/{reg['id']}/days/{first}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert took.is_success, took.text[:300]
    assert await _price_of(reg["id"]) == 7500
    opened = await api.post(f"/v1/registrations/{reg['id']}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is None
    assert await _price_of(reg["id"]) == 7500


async def test_moved_day_keeps_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = (await _day_ids(event_id))[:1]
    wish = {"date": (date.today() + timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{first}/move-preview", headers=keyed(coach), json={"wish": wish})
    assert glimpse.is_success, glimpse.text[:300]
    moved = await api.post(
        f"/v1/host/events/{event_id}/days/{first}/move-now",
        headers=keyed(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert moved.status_code == 201, moved.text[:400]
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is None
    assert await _price_of(noah) == 15000


async def test_changed_price_while_held_still_syncs(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    before = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert before.is_success, before.text[:300]
    await db.db.query("UPDATE event_options SET price_cents = 16000 WHERE id = $1", [option_id])
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is not None
    assert await _price_of(noah) == 16000


async def test_two_days_cancelled_one_after_another(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8, 12], price=15000)
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    days = await _day_ids(event_id)
    assert len(days) == 3
    for day_id in days[:2]:
        dropped = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach), json={"reason": "rain"})
        assert dropped.is_success, dropped.text[:300]
    assert await _price_of(noah) == 5000
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json().get("repriced") is None
    assert await _price_of(noah) == 5000
