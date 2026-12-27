import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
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


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], days: list[int]) -> tuple[str, str]:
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
            "methods": ["card", "venmo"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def _order(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, kids: list[str]) -> list[str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": kid, "optionId": option_id} for kid in kids], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return [r["id"] for r in made.json()["registrations"]]


async def _cancel_day(api: httpx.AsyncClient, parent: dict[str, str], day_id: str, kids: list[str]) -> dict:
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": day_id, "playerIds": kids})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day_id, "playerIds": kids, "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    return done.json()


async def _open_total(reg_ids: list[str]) -> int:
    rows = await db.db.query(
        "SELECT price_cents AS p, balance_due_cents AS b, payment_status AS pay, status FROM event_registrations WHERE id = ANY($1)", [reg_ids]
    )
    total = 0
    for row in rows:
        if row["pay"] in ("due", "failed") and row["status"] in ("held", "confirmed", "offered", "late_cancelled"):
            total += row["b"] if row["b"] is not None else row["p"]
    return total


async def test_sequential_late_days_end_at_half(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    [first, second] = await _day_ids(event_id)
    done = await _cancel_day(api, parent, first, [noah_id, leo_id])
    assert "$225 is left to pay." in done["message"]
    assert await _open_total(regs) == 22500
    done = await _cancel_day(api, parent, second, [noah_id, leo_id])
    assert "$150 is left to pay." in done["message"]
    assert await _open_total(regs) == 15000
    detail = await api.get(f"/v1/registrations/{regs[0]}", headers=keyed(parent))
    assert detail.is_success, detail.text[:300]


async def test_sequential_late_days_pre_0185_end_at_half(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    await db.db.query("UPDATE event_registrations SET refund_first_day_id = NULL WHERE id = ANY($1)", [regs])
    [first, second] = await _day_ids(event_id)
    done = await _cancel_day(api, parent, first, [noah_id, leo_id])
    assert "$225 is left to pay." in done["message"]
    done = await _cancel_day(api, parent, second, [noah_id, leo_id])
    assert "$150 is left to pay." in done["message"]
    assert await _open_total(regs) == 15000


async def test_sequential_late_days_reverse_order(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    [first, second] = await _day_ids(event_id)
    done = await _cancel_day(api, parent, second, [noah_id, leo_id])
    assert "$225 is left to pay." in done["message"]
    done = await _cancel_day(api, parent, first, [noah_id, leo_id])
    assert "$150 is left to pay." in done["message"]
    assert await _open_total(regs) == 15000


async def test_sequential_late_days_solo(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    regs = await _order(api, parent, event_id, option_id, [noah_id])
    [first, second] = await _day_ids(event_id)
    done = await _cancel_day(api, parent, first, [noah_id])
    assert "$112.50 is left to pay." in done["message"]
    done = await _cancel_day(api, parent, second, [noah_id])
    assert "$75 is left to pay." in done["message"]
    assert await _open_total(regs) == 7500


async def test_sequential_with_coach_cancel_between(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8, 12])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    [first, second, third] = await _day_ids(event_id)
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{second}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    assert await _open_total(regs) == 20000
    done = await _cancel_day(api, parent, first, [noah_id, leo_id])
    assert "$150 is left to pay." in done["message"]
    done = await _cancel_day(api, parent, third, [noah_id, leo_id])
    assert "$100 is left to pay." in done["message"]
    assert await _open_total(regs) == 10000


async def test_sequential_equals_whole_at_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id, leo_id]})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(parent),
        json={"eventId": event_id, "playerIds": [noah_id, leo_id], "reasonKey": "sick", "version": preview.json()["version"]},
    )
    assert done.is_success, done.text[:300]
    assert await _open_total(regs) == 15000


async def test_sequential_middle_cancel_stays_proportional(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, [5, 8, 12])
    regs = await _order(api, parent, event_id, option_id, [noah_id, leo_id])
    [first, second, _third] = await _day_ids(event_id)
    done = await _cancel_day(api, parent, first, [noah_id, leo_id])
    assert "$250 is left to pay." in done["message"]
    done = await _cancel_day(api, parent, second, [noah_id, leo_id])
    assert "$200 is left to pay." in done["message"]
    assert await _open_total(regs) == 20000
    kept = await db.db.query("SELECT COALESCE(sum(kept_cents),0)::int AS n FROM event_day_kept_fees WHERE registration_id = ANY($1)", [regs])
    assert kept[0]["n"] == 10000
