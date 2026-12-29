import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def test_draw_masks_juniors_for_non_hosts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "14U",
            "audience": "juniors",
            "capacity": 16,
            "schedule": {"startDate": start, "endDate": start, "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "14U", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open", "ageMax": 14}}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]
    year = int(world.today()[:4]) - 12

    async def family(name: str, kid_name: str, consent: bool) -> dict[str, str]:
        headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
        kid = await api.post(
            "/v1/players",
            headers=keyed(headers),
            json={"displayName": kid_name, "birthDate": f"{year}-03-01", "gender": "female", "guardianConsent": True, "level": {"tier": "green_ball"}},
        )
        assert kid.is_success, kid.text[:200]
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": kid.json()["id"], "photoConsent": consent},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        return headers

    first = await family("Parent One", "Kid1 Smith", True)
    await family("Parent Two", "Kid2 Smith", False)

    draft = await api.post(f"/v1/host/event-options/{option_id}/draw", headers=keyed(coach_headers), json={"format": "single_elimination", "seeding": "random"})
    assert draft.is_success, draft.text[:200]
    published_draw = await api.post(f"/v1/host/event-options/{option_id}/draw/publish", headers=keyed(coach_headers), json={})
    assert published_draw.is_success, published_draw.text[:200]

    guest = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw")).json()
    assert sorted(e["names"][0] for e in guest["entries"]) == ["Kid1 S.", "Kid2 S."]
    assert all("noPhotos" not in e for e in guest["entries"])
    entrant = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=first)).json()
    assert sorted(e["names"][0] for e in entrant["entries"]) == ["Kid1 Smith", "Kid2 S."]
    host = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach_headers)).json()
    [masked] = [e for e in host["entries"] if e["names"][0] == "Kid2 Smith"]
    assert masked["noPhotos"] == [True]
    assert host["permissions"] == {"canRunDraw": True, "canScore": True}
    anon = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw")).json()
    assert anon["permissions"] == {"canRunDraw": False, "canScore": False}
