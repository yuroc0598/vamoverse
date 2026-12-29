import httpx

from app.core import db
from tests import world
from tests.api.people import delete_account
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Stay Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole week", "priceCents": 0}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]
    return event_id, option_id


async def test_organizer_with_signups_cannot_delete(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    gone = await delete_account(api, keyed(coach_headers))
    assert gone.status_code == 409, gone.text[:200]


async def test_only_a_place_change_tells_families(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True},
    )
    assert placed.status_code in (200, 201), placed.text[:300]

    renamed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Stay Camp 2"})
    assert renamed.is_success, renamed.text[:200]
    assert await database.query("SELECT id FROM notifications WHERE kind = 'event.location_changed'") == []

    moved = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"locationName": "Mission Courts"})
    assert moved.is_success, moved.text[:200]
    assert moved.json()["notified"] == 1
    [note] = await database.query("SELECT body FROM notifications WHERE kind = 'event.location_changed'")
    assert note["body"] == "Now at Mission Courts."
