from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def test_a_cohost_is_invited_allowed_and_removed(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    friend_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Casey Lee"), "Casey Lee")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")

    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Summer Camp",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]

    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": friend["id"]})
    assert invited.status_code == 201, invited.text[:300]
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(friend_headers), json={"accept": True})
    assert answered.status_code == 204, answered.text[:200]
    seen = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert any(host["userId"] == friend["id"] for host in seen["hosts"])

    overreach = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(friend_headers), json={})
    assert overreach.status_code == 403, overreach.text[:200]

    host_id = next(host["hostId"] for host in seen["hosts"] if host["userId"] == friend["id"])
    removed = await api.delete(f"/v1/host/events/{event_id}/hosts/{host_id}", headers=keyed(coach_headers))
    assert removed.status_code == 204, removed.text[:200]
    gone = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert all(host["userId"] != friend["id"] for host in gone["hosts"])
