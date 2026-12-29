import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def test_match_checks_age_and_gender_on_dec_31(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    event_year = int(start[:4])
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Girls 12U",
            "audience": "juniors",
            "capacity": 16,
            "schedule": {"startDate": start, "endDate": start, "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Girls 12U", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "girls", "ageMax": 12}}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]

    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Mom Lee"), "Mom Lee")

    async def junior(name: str, birth_date: str, gender: str) -> None:
        made = await api.post(
            "/v1/players",
            headers=keyed(mom_headers),
            json={"displayName": name, "birthDate": birth_date, "gender": gender, "guardianConsent": True, "level": {"tier": "green_ball"}},
        )
        assert made.is_success, made.text[:200]

    await junior("Ana Lee", f"{event_year - 12}-12-31", "female")
    await junior("Bea Lee", f"{event_year - 13}-12-31", "female")
    await junior("Cal Lee", f"{event_year - 10}-06-01", "male")

    page = (await api.get(f"/v1/events/{event_id}", headers=mom_headers)).json()
    by = {p["displayName"]: p["options"][0] for p in page["family"]}
    assert by["Ana Lee"]["eligible"] is True
    assert by["Bea Lee"]["eligible"] is False and by["Bea Lee"]["reason"] == "too_old"
    assert by["Cal Lee"]["eligible"] is False and by["Cal Lee"]["reason"] == "gender"
