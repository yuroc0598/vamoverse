from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _draft(api: httpx.AsyncClient, coach_headers: dict[str, str], **over) -> str:
    start = date.fromisoformat(world.today()) + timedelta(days=10)
    end = start + timedelta(days=2)
    body = {
        "title": "Winter Camp",
        "description": "Three days of drills.",
        "bring": "Racket, water, sunscreen.",
        "locationName": "Central Park Courts",
        "audience": "juniors",
        "methods": ["venmo"],
        "capacity": 10,
        "schedule": {"startDate": start.isoformat(), "endDate": end.isoformat(), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "pricing": {"mode": "full", "priceCents": 24000},
    }
    body.update(over)
    made = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["event"]["id"]


async def test_bring_follows_the_description_access(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    stranger_headers = await onboard_player(api, await signup(api, fresh_phone(), "Sam Stranger"), "Sam Stranger")

    draft_id = await _draft(api, coach_headers)
    hidden = await api.get(f"/v1/events/{draft_id}", headers=stranger_headers)
    assert hidden.status_code == 404, hidden.text[:200]
    host_view = (await api.get(f"/v1/host/events/{draft_id}", headers=coach_headers)).json()["event"]
    assert (host_view["description"], host_view["bring"]) == ("Three days of drills.", "Racket, water, sunscreen.")

    unlisted_id = await _draft(api, coach_headers, listed=False)
    published = await api.post(f"/v1/host/events/{unlisted_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    seen = (await api.get(f"/v1/events/{unlisted_id}", headers=stranger_headers)).json()["event"]
    assert (seen["description"], seen["bring"]) == ("Three days of drills.", "Racket, water, sunscreen.")
    found = (await api.get("/v1/events", headers=stranger_headers)).json()["items"]
    assert [e["id"] for e in found] == []

    listed_id = await _draft(api, coach_headers, title="Listed Camp")
    published = await api.post(f"/v1/host/events/{listed_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    cards = (await api.get("/v1/events", headers=stranger_headers)).json()["items"]
    assert len(cards) == 1 and "Racket" not in str(cards)

    plain_id = await _draft(api, coach_headers, title="Plain Camp")
    await database.query("UPDATE events SET bring = NULL WHERE id = $1", [plain_id])
    published = await api.post(f"/v1/host/events/{plain_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    plain = (await api.get(f"/v1/events/{plain_id}", headers=stranger_headers)).json()["event"]
    assert (plain["description"], plain["bring"]) == ("Three days of drills.", None)


async def test_full_price_keeps_one_option_after_a_change(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    event_id = await _draft(api, coach_headers)
    before = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert len(before["options"]) == 1 and len(before["days"]) == 3
    assert before["options"][0]["priceCents"] == 24000
    changed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"pricing": {"mode": "full", "priceCents": 26000}})
    assert changed.is_success, changed.text[:200]
    after = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert len(after["options"]) == 1 and after["options"][0]["priceCents"] == 26000
