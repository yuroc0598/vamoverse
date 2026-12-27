from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _camp_with_money(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    friend_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Casey Lee"), "Casey Lee")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")
    handle = await api.patch("/v1/coach/pay-methods", headers=keyed(coach_headers), json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Camp",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": friend["id"]})
    assert invited.status_code == 201, invited.text[:300]
    return coach_headers, friend_headers, event_id, friend["id"]


async def test_invited_event_read_is_gated(api: httpx.AsyncClient) -> None:
    _coach, friend, event_id, _fid = await _camp_with_money(api)
    seen = await api.get(f"/v1/host/events/{event_id}", headers=keyed(friend))
    assert seen.status_code == 200, seen.text[:300]
    body = seen.json()
    assert body["event"]["title"] == "Summer Camp"
    assert body["event"]["kind"] == "camp"
    assert body["event"]["locationName"] == "Central Park Courts"
    assert body["event"]["timezone"]
    assert len(body["days"]) > 0
    assert all(d["seatsTaken"] == 0 for d in body["days"])
    assert body["options"] == []
    assert body["counts"] == {"confirmed": 0, "held": 0, "waitlisted": 0, "owedCents": 0, "text": ""}
    assert body["priceFromCents"] == 0
    assert body["event"]["pricing"]["pricePerDayCents"] is None
    assert body["event"]["methods"] == []
    assert body["waiver"] is None
    assert body["myRole"] == "invited"
    assert body["invitedBy"] == "Alex Rivera"
    assert body["powersText"].startswith("You can see")
    assert any(h["name"] == "Alex Rivera" for h in body["hosts"])
    assert body["permissions"]["canViewSignups"] is True
    assert body["permissions"]["canManageMoney"] is False


async def test_invited_inside_reads_refused(api: httpx.AsyncClient) -> None:
    _coach, friend, event_id, _fid = await _camp_with_money(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 LIMIT 1", [event_id])
    for method, path in [
        ("GET", f"/v1/host/events/{event_id}/registrations"),
        ("GET", f"/v1/host/events/{event_id}/roster-summary"),
        ("GET", f"/v1/host/events/{event_id}/registrations/csv"),
        ("GET", f"/v1/host/events/{event_id}/days/{day['id']}/attendance"),
        ("GET", f"/v1/host/events/{event_id}/refunds"),
    ]:
        res = await api.request(method, path, headers=keyed(friend))
        assert res.status_code == 404, f"{path}: {res.status_code} {res.text[:200]}"


async def test_invited_money_and_chat_show_nothing(api: httpx.AsyncClient) -> None:
    _coach, friend, event_id, _fid = await _camp_with_money(api)
    summary = await api.get("/v1/coach/money/summary", headers=keyed(friend))
    assert summary.status_code == 200, summary.text[:200]
    assert summary.json()["collectedCents"] == 0
    threads = await db.db.query("SELECT id FROM conversations WHERE event_id = $1 AND kind = 'event' LIMIT 1", [event_id])
    assert threads, "an event group thread exists to probe"
    read = await api.get(f"/v1/threads/{threads[0]['id']}/messages", headers=keyed(friend))
    assert read.status_code in (403, 404), read.text[:200]


async def test_accepted_event_read_is_full(api: httpx.AsyncClient) -> None:
    _coach, friend, event_id, _fid = await _camp_with_money(api)
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(friend), json={"accept": True})
    assert answered.status_code == 204, answered.text[:200]
    seen = await api.get(f"/v1/host/events/{event_id}", headers=keyed(friend))
    assert seen.status_code == 200, seen.text[:300]
    body = seen.json()
    assert body["myRole"] == "cohost"
    assert len(body["options"]) == 1
    assert "invitedBy" not in body
