import json

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def test_roster_and_csv_hide_contacts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Private Camp",
            "capacity": 10,
            "schedule": {"startDate": "2030-06-01", "endDate": "2030-06-05", "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    maya_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    players = (await api.get("/v1/players", headers=maya_headers)).json()["items"]
    maya_id = next(p["id"] for p in players if p["guardianUserId"] is None)
    [maya] = await database.query("SELECT phone FROM users WHERE display_name = 'Maya Chen'")
    assert maya["phone"].startswith("+1628555")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_id, "photoConsent": False, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]

    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers)).json()["items"]
    assert len(rows) == 1 and rows[0]["noPhotos"] is True
    blob = json.dumps(rows)
    assert "@" not in blob and "+1415" not in blob and maya["phone"] not in blob

    sheet = (await api.get(f"/v1/host/events/{event_id}/registrations/csv", headers=coach_headers)).json()
    assert sheet["filename"] == "private-camp-signups.csv"
    assert "No photos" in sheet["csv"] and "@" not in sheet["csv"] and "+1415" not in sheet["csv"]
