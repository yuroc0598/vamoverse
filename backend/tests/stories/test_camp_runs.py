from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_a_camp_fills_waitlists_cancels_a_day_and_settles_money(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Doubles Camp",
            "capacity": 1,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    assert created.json()["event"]["status"] == "draft"
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert len(detail["days"]) == 3
    option_id = detail["options"][0]["id"]

    maya_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    maya = next(p for p in (await api.get("/v1/players", headers=maya_headers)).json()["items"] if p["guardianUserId"] is None)
    sam_headers = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    sam = next(p for p in (await api.get("/v1/players", headers=sam_headers)).json()["items"] if p["guardianUserId"] is None)
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya["id"], "photoConsent": True},
    )
    assert first.status_code in (200, 201), first.text[:300]
    assert first.json()["registration"]["status"] == "confirmed"
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(sam_headers),
        json={"optionId": option_id, "playerId": sam["id"], "photoConsent": True},
    )
    assert second.status_code in (200, 201), second.text[:300]
    assert second.json()["registration"]["status"] == "waitlisted"
    reg1, reg2 = first.json()["registration"]["id"], second.json()["registration"]["id"]

    left = await api.post(f"/v1/registrations/{reg2}/cancel", headers=keyed(sam_headers), json={})
    assert left.is_success, left.text[:200]
    assert left.json()["registration"]["status"] == "cancelled"

    gone = await api.post(f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/cancel", headers=keyed(coach_headers), json={"reason": "Storm"})
    assert gone.is_success, gone.text[:200]
    assert gone.json()["owedReducedCents"] == 1667

    sent = await api.post(f"/v1/registrations/{reg1}/mark-sent", headers=keyed(maya_headers), json={"method": "venmo"})
    assert sent.is_success, sent.text[:200]
    cashed = await api.post(f"/v1/host/registrations/{reg1}/mark-paid", headers=keyed(coach_headers), json={})
    assert cashed.is_success, cashed.text[:200]
    out = await api.post(f"/v1/registrations/{reg1}/cancel", headers=keyed(maya_headers), json={})
    assert out.is_success, out.text[:200]
    after = (await api.get(f"/v1/registrations/{reg1}", headers=maya_headers)).json()["registration"]
    assert (after["status"], after["priceCents"]) == ("cancelled", 3333)

    [row] = await database.query(
        "SELECT (SELECT count(*) FROM event_registrations WHERE event_id = $1 AND status = 'cancelled') AS cancelled,"
        " (SELECT count(*) FROM event_registrations WHERE event_id = $1 AND status NOT IN ('cancelled')) AS open,"
        " (SELECT count(*) FROM event_days WHERE event_id = $1 AND status = 'cancelled') AS days_gone",
        [event_id],
    )
    assert (row["cancelled"], row["open"], row["days_gone"]) == (2, 0, 1)


async def test_a_juniors_camp_needs_a_reviewed_safety_check(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    body = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Junior Camp",
        "capacity": 8,
        "audience": "juniors",
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["venmo"],
        "options": [{"label": "Whole camp", "priceCents": 5000}],
    }
    refused = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "safety_required"
    filed = await api.post(
        "/v1/coach/safety-check",
        headers=keyed(coach_headers),
        json={"method": "background_check", "reference": "CHK-1"},
    )
    assert filed.status_code in (200, 201, 204), filed.text[:200]
    again = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert again.status_code == 403, again.text[:200]
    assert again.json()["error"]["details"]["reason"] == "safety_required"
