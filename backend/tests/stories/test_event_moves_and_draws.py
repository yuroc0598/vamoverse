from __future__ import annotations

from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as _people


def _day(n: int) -> str:
    return (date.fromisoformat(world.today()) + timedelta(days=n)).isoformat()


async def _coach() -> tuple[dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    return teacher, coach


async def _match_camp(api: httpx.AsyncClient, team: dict) -> tuple[str, str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=team,
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Open",
            "capacity": 100,
            "schedule": {"startDate": _day(14), "endDate": _day(15), "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [
                {
                    "label": "Singles",
                    "priceCents": 0,
                    "capacity": 16,
                    "division": {"format": "singles", "gender": "open", "ageMin": None, "ageMax": None, "level": None},
                }
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=team, json={})).status_code in (200, 201)
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=team)).json()["options"][0]["id"]
    return event_id, option_id, event_id


async def test_draw_waits_for_paying_or_deciding_entries(api: httpx.AsyncClient) -> None:
    _teacher, team = await _coach()
    _event_id, option_id, _same = await _match_camp(api, team)
    ids = []
    for name in ("Ann Kim", "Bo Kim", "Cy Kim"):
        player = await world.player(name)
        [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [player["userId"]])
        placed = await api.post(
            f"/v1/events/{_event_id}/registrations",
            headers={**(await on_the_phone(player)), "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        ids.append(placed.json()["registration"]["id"])
    await _db.db.query("UPDATE event_registrations SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1", [ids[2]])
    denied = await api.post(
        f"/v1/host/event-options/{option_id}/draw", headers={**team, "Idempotency-Key": uuid4().hex}, json={"format": "round_robin", "seeding": "random"}
    )
    assert refusal(denied)[2] == "entries_paying", denied.text[:300]
    assert refusal(denied)[1] == "conflict"
    await _db.db.query("UPDATE event_registrations SET status = 'confirmed' WHERE id = $1", [ids[2]])
    made = await api.post(
        f"/v1/host/event-options/{option_id}/draw", headers={**team, "Idempotency-Key": uuid4().hex}, json={"format": "round_robin", "seeding": "random"}
    )
    assert made.status_code in (200, 201), made.text[:300]


async def _camp_two_options(api: httpx.AsyncClient, team: dict, two_capacity: int | None) -> tuple[str, str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=team,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "capacity": 10,
            "schedule": {"startDate": _day(10), "endDate": _day(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [
                {"label": "Whole camp", "priceCents": 30000},
                {"label": "Two days", "priceCents": 30000, "capacity": two_capacity, "dates": [_day(10), _day(11)]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=team, json={})).status_code in (200, 201)
    options = (await api.get(f"/v1/host/events/{event_id}", headers=team)).json()["options"]
    return event_id, options[0]["id"], options[1]["id"]


async def _join(api: httpx.AsyncClient, event_id: str, option_id: str, name: str) -> tuple[dict, str]:
    player = await world.player(name)
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [player["userId"]])
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(player)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    return player, placed.json()["registration"]["id"]


async def test_move_targets_count_mover_seat_and_same_option_refused(api: httpx.AsyncClient) -> None:
    _teacher, team = await _coach()
    event_id, whole_id, two_id = await _camp_two_options(api, team, 1)
    await _join(api, event_id, two_id, "Bo Kim")
    _ann, ann_reg = await _join(api, event_id, whole_id, "Ann Kim")
    targets = await api.get(f"/v1/host/registrations/{ann_reg}/move-targets", headers=team)
    assert targets.status_code == 200, targets.text[:300]
    two = next(t for t in targets.json()["targets"] if t["optionId"] == two_id)
    assert (two["allowed"], two["full"], two["seatsLeft"]) == (True, True, 0)
    assert "is full (1 spot). Move Ann anyway? That makes 2 players." in two["confirm"]
    [ann_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [_ann["userId"]])
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(_ann)), "Idempotency-Key": uuid4().hex},
        json={"optionId": two_id, "playerId": ann_player["id"], "photoConsent": True},
    )
    assert second.status_code in (200, 201), second.text[:300]
    moved = await api.post(f"/v1/host/registrations/{ann_reg}/move", headers={**team, "Idempotency-Key": uuid4().hex}, json={"toOptionId": two_id})
    assert refusal(moved)[2] == "already_registered", moved.text[:300]
