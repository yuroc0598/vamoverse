import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


def _match_body(divisions: list[dict], **over) -> dict:
    start = world.in_days(14)
    end = world.in_days(15)
    body = {
        "kind": "match",
        "locationName": "Central Park Courts",
        "title": "Fall Open",
        "audience": "adults",
        "capacity": 300,
        "schedule": {"startDate": start, "endDate": end, "startTime": "08:00", "endTime": "18:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": divisions,
    }
    body.update(over)
    return body


def _division(label: str, format: str, capacity: int = 16, **over) -> dict:
    option = {"label": label, "priceCents": 0, "capacity": capacity, "division": {"format": format, "gender": "open"}}
    option["division"].update(over)
    return option


async def test_division_limits_hold_on_create(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)

    async def refused(divisions: list[dict], reason: str) -> None:
        answer = await api.post("/v1/host/events", headers=keyed(coach_headers), json=_match_body(divisions))
        assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (400, reason), answer.text[:200]

    await refused([_division("Open", "singles", capacity=129)], "division_invalid")
    await refused([_division("Doubles", "doubles", capacity=15)], "division_invalid")
    await refused([_division("Boys", "singles", gender="boys")], "division_invalid")

    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json=_match_body(
            [
                _division("Men 4.0", "singles", gender="men", capacity=16, level={"system": "ntrp", "min": 3.5, "max": 4.0}),
                _division("Open doubles", "doubles", capacity=32),
            ]
        ),
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    options = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]
    division = next(o for o in options if o["label"] == "Men 4.0")
    assert division["division"]["format"] == "singles" and division["division"]["gender"] == "men"

    camp = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "capacity": 10,
            "schedule": {
                "startDate": world.in_days(20),
                "endDate": world.in_days(20),
                "startTime": "09:00",
                "endTime": "12:00",
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Day", "priceCents": 0, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert (camp.status_code, camp.json()["error"]["details"]["reason"]) == (400, "option_invalid")


async def test_divisions_lock_once_people_enter(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers = await card_coach(api)
    made = await api.post("/v1/host/events", headers=keyed(coach_headers), json=_match_body([_division("Open", "singles")]))
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    renamed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Fall Open 2"})
    assert renamed.is_success, renamed.text[:200]
    [option] = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]
    assert option["division"]["format"] == "singles"
    bare = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach_headers),
        json={"options": [{"id": option["id"], "label": "Open", "priceCents": 0, "capacity": 16}]},
    )
    assert (bare.status_code, bare.json()["error"]["details"]["reason"]) == (400, "division_invalid")

    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    parent_headers, player_id = await camper(api, "Ann Entrant")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": option["id"], "playerId": player_id, "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    locked = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach_headers),
        json={"options": [{"id": option["id"], "label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "doubles", "gender": "open"}}]},
    )
    assert (locked.status_code, locked.json()["error"]["details"]["reason"]) == (409, "division_locked")
