import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_roster_trails_waitlist_and_remove_drops_taken(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Roster Camp",
            "capacity": 1,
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

    async def join(name: str) -> str:
        headers, player_id = await camper(api, name)
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": player_id, "photoConsent": True},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        return placed.json()["registration"]["id"]

    ann_reg = await join("Ann Lee")
    omar_reg = await join("Omar Haddad")

    async def rows() -> list[dict]:
        return (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers)).json()["items"]

    listed = await rows()
    assert [r["status"] for r in listed] == ["confirmed", "waitlisted"]
    assert "Omar" in listed[-1]["playerName"]
    summary = (await api.get(f"/v1/host/events/{event_id}/roster-summary", headers=coach_headers)).json()
    assert summary["taken"] == 1

    removed = await api.post(f"/v1/host/registrations/{ann_reg}/remove", headers=keyed(coach_headers), json={"refund": "none"})
    assert removed.is_success, removed.text[:200]
    after = await rows()
    [gone] = [r for r in after if r["registrationId"] == ann_reg]
    assert gone["status"] == "cancelled" and gone["closed"] is True
    [omar] = [r for r in after if r["registrationId"] == omar_reg]
    assert omar["status"] == "confirmed"
    assert (await api.get(f"/v1/host/events/{event_id}/roster-summary", headers=coach_headers)).json()["taken"] == 1
