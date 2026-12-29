import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup
from tests.stories.people import camper, card_coach


async def test_cohost_cannot_touch_money(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(18)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Cohost Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    sam_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Sam Fox"), "Sam Fox")
    [sam_user] = await database.query("SELECT id FROM users WHERE display_name = 'Sam Fox'")
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": sam_user["id"]})
    assert invited.is_success, invited.text[:200]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert accepted.is_success, accepted.text[:200]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    option_id, day_id = detail["options"][0]["id"], detail["days"][0]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]

    async def refused(method: str, url: str, body: dict) -> None:
        answer = await api.request(method, url, headers=keyed(sam_headers), json=body)
        assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (403, "creator_only"), answer.text[:200]

    await refused("POST", f"/v1/host/registrations/{reg_id}/mark-paid", {"method": "cash"})
    await refused("POST", f"/v1/host/registrations/{reg_id}/waive-fee", {})
    await refused("POST", f"/v1/host/registrations/{reg_id}/remove", {"refund": "full"})
    await refused("POST", f"/v1/host/events/{event_id}/days/{day_id}/cancel", {})
    await refused("POST", f"/v1/host/events/{event_id}/cancel", {})
