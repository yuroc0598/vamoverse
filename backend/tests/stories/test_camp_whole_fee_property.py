import random
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str) -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = __import__("re").search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _junior_of(api: httpx.AsyncClient, seed: int) -> tuple[dict[str, str], str]:
    parent = await world.player(f"Prop Parent {seed}")
    kid = await world.junior(parent, f"Kid {seed}", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    return await on_the_phone(parent), kid["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], starts: list[int], full_days: int, late_pct: int, pricing: dict) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Courts",
            "title": "Prop Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(min(starts)),
                "endDate": _in(max(starts)),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": sorted({_weekday(s) for s in starts}),
            },
            "refund": {"fullRefundDaysBefore": full_days, "lateRefundPct": late_pct},
            "methods": ["card"],
            "pricing": pricing,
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


async def _signup(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, kid_id: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": kid_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["registration"]["id"]


async def _price_of(reg_id: str) -> int:
    [row] = await db.db.query("SELECT status, price_cents AS price FROM event_registrations WHERE id = $1", [reg_id])
    return row["price"] if row["status"] == "late_cancelled" else 0


async def test_whole_fee_equals_sequential_singles(api: httpx.AsyncClient) -> None:
    rng = random.Random(281)
    for case in range(30):
        n_days = rng.choice([1, 2, 2, 3])
        first_in = rng.choice([2, 5, 10, 20])
        starts = [first_in + 3 * i for i in range(n_days)]
        full_days = rng.choice([0, 3, 7])
        late_pct = rng.choice([0, 25, 50, 75, 100])
        per_day_mode = rng.random() < 0.4
        day_price = rng.choice([5000, 7500, 8333, 10000])
        pricing = {"mode": "per_day", "pricePerDayCents": day_price} if per_day_mode else {"mode": "full", "priceCents": day_price * n_days}
        coached_off_first = n_days > 1 and rng.random() < 0.3
        coach = await _coach(api, f"Coach {case}")
        event_a, option_a = await _camp(api, coach, starts, full_days, late_pct, pricing)
        event_b, option_b = await _camp(api, coach, starts, full_days, late_pct, pricing)
        parent_a, kid_a = await _junior_of(api, 1000 + case)
        parent_b, kid_b = await _junior_of(api, 2000 + case)
        reg_a = await _signup(api, parent_a, event_a, option_a, kid_a)
        reg_b = await _signup(api, parent_b, event_b, option_b, kid_b)
        days_a = await _day_ids(event_a)
        days_b = await _day_ids(event_b)
        assert len(days_a) == len(days_b) == n_days
        if coached_off_first:
            for reg, day in ((reg_a, days_a[0]), (reg_b, days_b[0])):
                removed = await api.post(f"/v1/host/registrations/{reg}/days/{day}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
                assert removed.status_code == 200, removed.text[:300]
            days_a, days_b = days_a[1:], days_b[1:]
        preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent_a), json={"eventId": event_a})
        assert preview.is_success, preview.text[:300]
        whole_lines = [line["feeCents"] for player in preview.json()["players"] for line in player["feeLines"] if line["feeCents"]]
        whole = await api.post("/v1/registrations/cancel", headers=keyed(parent_a), json={"eventId": event_a, "reasonKey": "sick"})
        assert whole.is_success, whole.text[:300]
        single_lines = []
        for day in days_b:
            single = await api.post(f"/v1/registrations/{reg_b}/days/{day}/cancel", headers=keyed(parent_b))
            assert single.is_success, single.text[:300]
            if single.json()["feeKeptCents"]:
                single_lines.append(single.json()["feeKeptCents"])
        assert await _price_of(reg_a) == await _price_of(reg_b), f"case {case}: whole vs sequential bill"
        assert sum(whole_lines) == sum(single_lines), f"case {case}: whole vs sequential fee total"
        assert whole_lines == single_lines, f"case {case}: whole vs sequential fee lines"
