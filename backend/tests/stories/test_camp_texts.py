from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def test_gap_days_label_is_ready_on_all_pages(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {
                "startDate": _in(9),
                "endDate": _in(11),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(9), _weekday(11)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    host_label = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["event"]["daysLabel"]
    public_label = (await api.get(f"/v1/events/{event_id}", headers=coach)).json()["event"]["daysLabel"]
    listed = await api.get("/v1/events", headers=coach, params={"query": "Winter Junior"})
    [card] = [c for c in listed.json()["items"] if c["id"] == event_id]
    assert host_label == public_label == card["daysLabel"]
    assert " and " in host_label and "–" not in host_label


async def test_consecutive_days_keep_the_range(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Summer Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    label = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["event"]["daysLabel"]
    assert "–" in label and " and " not in label


async def test_240_age_text_carries_the_year(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "title": "Spring Open",
            "audience": "all",
            "capacity": 32,
            "schedule": {"startDate": _in(9), "endDate": _in(10), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [
                {"label": "Boys 12s", "priceCents": 0, "capacity": 8, "division": {"format": "singles", "gender": "mixed"}},
            ],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id, option_id = created.json()["event"]["id"], created.json()["options"][0]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noah Kim", 2015)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True},
    )
    assert made.status_code == 201, made.text[:300]
    rows = await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)
    assert rows.is_success, rows.text[:200]
    year = int(_in(9)[:4])
    assert rows.json()["items"][0]["ageText"] == f"{year - 2015} on Dec 31, {year}"


async def test_tournament_capacity_sentence(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "title": "Spring Open",
            "audience": "all",
            "capacity": 4,
            "schedule": {"startDate": _in(9), "endDate": _in(10), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [
                {"label": "Boys 12s", "priceCents": 0, "capacity": 8, "division": {"format": "singles", "gender": "mixed"}},
            ],
        },
    )
    assert created.status_code == 400, created.text[:300]
    assert created.json()["error"]["message"] == "A division can’t hold more players than the whole tournament."
