from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def test_a_coach_plans_camp_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await on_the_phone(await world.coach("Alex Rivera"))
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Doubles Camp",
            "capacity": 4,
            "schedule": {"startDate": start, "endTime": "12:00", "endDate": end, "startTime": "09:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert len(days) == 3
    first = await api.put(f"/v1/host/events/{event_id}/days/{days[0]['id']}/plan", headers=coach_headers, json={"skills": ["serve", "forehand"]})
    assert first.is_success, first.text[:200]
    assert first.json() == {"dayId": days[0]["id"], "skills": ["forehand", "serve"], "text": first.json()["text"]}
    assert first.json()["text"] != ""
    second = await api.put(f"/v1/host/events/{event_id}/days/{days[1]['id']}/plan", headers=coach_headers, json={"skills": ["volley"]})
    assert (second.status_code, second.json()["skills"]) == (200, ["volley"])
    changed = await api.put(f"/v1/host/events/{event_id}/days/{days[0]['id']}/plan", headers=coach_headers, json={"skills": []})
    assert (changed.status_code, changed.json()["skills"]) == (200, [])
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert [day["skills"] for day in detail["days"] if day["id"] == days[0]["id"]] == [[]]
    gone = await api.post(f"/v1/host/events/{event_id}/days/{days[2]['id']}/cancel", headers=keyed(coach_headers), json={"reason": "Storm"})
    assert gone.is_success, gone.text[:200]
