import httpx

from app.core import db
from tests import world
from tests.stories import people
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup
from tests.stories.people import card_coach


async def test_lesson_sessions_carry_no_event_fields(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    made = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(10),
            "startTime": "19:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    session = {"id": await people.session_id(made.json()["offering"]["id"])}
    items = (await api.get("/v1/coach/sessions", headers=coach_headers)).json()["items"]
    [view] = [s for s in items if s["id"] == session["id"]]
    assert (view["eventId"], view["optionId"], view["eventTitle"]) == (None, None, None)


async def test_event_day_id_resolves_to_its_event(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Map Camp",
            "audience": "juniors",
            "capacity": 8,
            "schedule": {"startDate": start, "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Mon-Wed", "priceCents": 10000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    [day] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    got = (await api.get(f"/v1/coach/sessions/{day['id']}", headers=coach_headers)).json()
    assert (got["eventId"], got["optionId"]) == (event_id, None)

    other_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Other Coach"), "Other Coach")
    missing = await api.get(f"/v1/coach/sessions/{day['id']}", headers=other_headers)
    assert missing.status_code == 404, missing.text[:200]
