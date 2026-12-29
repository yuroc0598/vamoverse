import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import camper as _camper
from tests.stories.people import card_coach


async def test_view_explains_ineligibility_per_member(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    end = world.in_days(16)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": 10,
            "ageMax": 13,
            "level": {"tiers": ["green_ball"]},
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

    dave_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    year = int(world.today()[:4])

    async def junior(name: str, birth_year: int, tier: str) -> None:
        made = await api.post(
            "/v1/players",
            headers=keyed(dave_headers),
            json={"displayName": name, "birthYear": birth_year, "gender": "male", "guardianConsent": True, "level": {"tier": tier}},
        )
        assert made.is_success, made.text[:200]

    await junior("Kai Kim", year - 11, "green_ball")
    await junior("Tiny Kim", year - 7, "green_ball")
    await junior("Ora Kim", year - 11, "orange_ball")

    page = (await api.get(f"/v1/events/{event_id}", headers=dave_headers)).json()
    assert all(p["displayName"] != "Dave Kim" for p in page["family"])
    by = {p["displayName"]: p["options"][0] for p in page["family"]}
    assert by["Kai Kim"]["eligible"] is True
    assert by["Tiny Kim"]["eligible"] is False and by["Tiny Kim"]["reason"] == "too_young"
    assert "This camp is for ages" in by["Tiny Kim"]["message"]
    assert by["Ora Kim"]["eligible"] is False and by["Ora Kim"]["reason"] == "tier_not_allowed"
    assert page["viewer"]["eligible"] is True


async def test_waiver_versions_and_used_options_stay(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    end = world.in_days(16)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Edit Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "waiverBody": "Tennis has risks.",
            "options": [{"label": "Whole week", "priceCents": 0}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    assert created.json()["waiver"]["version"] == 1
    event_id = created.json()["event"]["id"]
    first = await api.put(f"/v1/host/events/{event_id}/waiver", headers=keyed(coach_headers), json={"body": "Version two."})
    assert first.json()["waiver"]["version"] == 2
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Edit Camp 2026", "capacity": 12})
    assert (edited.json()["event"]["title"], edited.json()["event"]["capacity"]) == ("Edit Camp 2026", 12)

    parent_headers, player_id = await _camper(api, "Maya Chen")
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]
    waiver_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["waiver"]["id"]
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={
            "optionId": option_id,
            "playerId": player_id,
            "photoConsent": True,
            "waiver": {"waiverId": waiver_id, "signatureName": "Maya Chen", "agree": True},
        },
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    drop = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach_headers),
        json={"options": [{"label": "Only new", "priceCents": 0}]},
    )
    assert (drop.status_code, drop.json()["error"]["details"]["reason"]) == (409, "option_in_use")
