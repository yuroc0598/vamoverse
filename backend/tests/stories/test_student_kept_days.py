from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

CLIENTS = "/v1/coach/clients"


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    return await on_the_phone(parent), noah["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


def _label(days: int) -> str:
    day = date.today() + timedelta(days=days)
    return f"{day:%b} {day.day}"


async def test_reported_then_cancelled_day_drops_from_student_row(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id = await _family(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(5),
                "endDate": _in(7),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(5), _weekday(6), _weekday(7)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash", "zelle"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": created.json()["options"][0]["id"], "playerId": noah_id, "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 3
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent_headers), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    middle = await api.post(f"/v1/registrations/{reg_id}/days/{days[1]['id']}/cancel", headers=keyed(parent_headers))
    assert middle.is_success, middle.text[:300]
    page = (await api.get(f"{CLIENTS}/{noah_id}", headers=coach_headers)).json()
    assert len(page["notPaid"]["rows"]) == 1
    [row] = page["notPaid"]["rows"]
    assert _label(6) not in row["whenText"]
    assert _label(5) in row["whenText"] and _label(7) in row["whenText"]
