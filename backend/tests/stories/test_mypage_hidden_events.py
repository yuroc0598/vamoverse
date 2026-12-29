import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup
from tests.stories.people import card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    [coach] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["id"]])
    start = world.in_days(14)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Full camp", "priceCents": 15000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    [coach] = await db.db.query("SELECT slug FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    return event_id, coach["slug"]


async def test_hide_and_unhide_a_camp(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, slug = await _camp(api, coach_headers)

    async def public() -> list:
        return (await api.get(f"/v1/coaches/{slug}/schedule")).json()["events"]

    assert len(await public()) == 1
    hid = await api.patch("/v1/coach/page", headers=keyed(coach_headers), json={"hideEventId": event_id})
    assert hid.json()["hiddenEventIds"] == [event_id]
    assert await public() == []
    unhid = await api.patch("/v1/coach/page", headers=keyed(coach_headers), json={"unhideEventId": event_id})
    assert unhid.json()["hiddenEventIds"] == []
    assert len(await public()) == 1


async def test_hide_refuses_strangers_camps(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, _ = await _camp(api, coach_headers)
    other_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Coach Blake"), "Coach Blake")
    refused = await api.patch("/v1/coach/page", headers=keyed(other_headers), json={"hideEventId": event_id})
    assert refused.status_code == 404, refused.text[:200]
    missing = await api.patch("/v1/coach/page", headers=keyed(coach_headers), json={"hideEventId": "evt_missing"})
    assert missing.status_code == 404, missing.text[:200]


async def test_find_matches_venue_names(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(14)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Venue Camp",
            "capacity": 10,
            "locationName": "Fremont Tennis Center",
            "schedule": {"startDate": start, "endDate": start, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Day", "priceCents": 0}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    found = (await api.get("/v1/events", params={"kind": "camp", "query": "Fremont"})).json()["items"]
    assert [e["id"] for e in found] == [event_id]
    assert (await api.get("/v1/events", params={"kind": "camp", "query": "Oakland"})).json()["items"] == []


async def test_published_day_hides_an_open_slot(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    day = world.in_days(14)
    lesson = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Slot",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": day,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert lesson.status_code in (200, 201), lesson.text[:300]
    [coach] = await database.query("SELECT slug FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    before = (await api.get(f"/v1/coaches/{coach['slug']}/schedule")).json()
    assert len(before["sessions"]) == 1
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Cover Camp",
            "capacity": 10,
            "schedule": {"startDate": day, "endDate": day, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Day", "priceCents": 0}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    published = await api.post(f"/v1/host/events/{made.json()['event']['id']}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    after = (await api.get(f"/v1/coaches/{coach['slug']}/schedule")).json()
    assert after["sessions"] == []
