import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests.stories.conftest import business_at, fresh_phone, keyed, onboard_coach, onboard_player, signup

ZONE = ZoneInfo("America/Los_Angeles")


async def test_a_coach_sets_up_and_runs_lessons(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    first = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert first.status_code == 201, first.text[:200]
    second = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Back Courts"})
    assert second.status_code == 201, second.text[:200]
    ordered = await api.put("/v1/coach/court-order", headers=coach_headers, json={"courtIds": [second.json()["id"], first.json()["id"]]})
    assert [c["name"] for c in ordered.json()["items"]] == ["Back Courts", "Center Court"], ordered.text[:200]
    hours = await api.put(
        "/v1/coach/hours",
        headers=coach_headers,
        json={"hours": [{"weekday": 6, "startTime": "09:00", "endTime": "12:00", "courtId": first.json()["id"]}], "gapMinutes": 15},
    )
    assert hours.is_success, hours.text[:200]
    assert (hours.json()["gapMinutes"], len(hours.json()["hours"])) == (15, 1)
    pay = await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert pay.is_success, pay.text[:200]
    assert (pay.json()["venmoHandle"], pay.json()["takesCash"]) == ("alex-tennis", True)

    today = datetime.now(ZONE).date()
    weekday = today + timedelta(days=2 if today.weekday() == 4 else 1)
    live = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Lunch Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["venmo", "cash"],
            "courtId": first.json()["id"],
            "startDate": weekday.isoformat(),
            "startTime": "12:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert live.is_success, live.text[:300]
    saturday = (weekday + timedelta(days=(5 - weekday.weekday()) % 7)).isoformat()
    weekly = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["venmo", "cash"],
            "courtId": first.json()["id"],
            "startDate": saturday,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
            "repeatWeekdays": [6],
        },
    )
    assert weekly.is_success, weekly.text[:300]
    provider_id = weekly.json()["offering"]["providerId"]

    sam_headers = await onboard_player(api, await signup(api, fresh_phone(), "Sam Okafor"), "Sam Okafor")
    sam_phone = (await api.get("/v1/me/account", headers=sam_headers)).json()["phone"]
    imported = await api.post("/v1/coach/client-invites", headers=keyed(coach_headers), json={"contacts": [{"name": "Sam Okafor", "phone": sam_phone}]})
    assert imported.json()["added"] == 1, imported.text[:200]
    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()
    code = re.search(r"invite=([0-9a-f]+)", page["inviteUrl"]).group(1)
    joined = await api.post("/v1/me/coaches", headers=keyed(sam_headers), json={"code": code})
    assert joined.is_success, joined.text[:200]
    clients = await api.get("/v1/coach/clients", headers=coach_headers, params={"limit": 10})
    assert any(c["playerName"] == "Sam Okafor" for c in clients.json()["items"]), clients.text[:300]

    ken_headers = await onboard_player(api, await signup(api, fresh_phone(), "Ken Ito"), "Ken Ito")
    sessions = (await api.get("/v1/sessions", headers=sam_headers, params={"limit": 10})).json()["items"]
    assert sessions, "coach sessions are listed"
    asked = await api.post("/v1/connection-requests", headers=keyed(ken_headers), json={"userId": sessions[0]["providerUserId"]})
    assert asked.is_success, asked.text[:200]
    incoming = (await api.get("/v1/connection-requests", headers=coach_headers)).json()["incoming"]
    assert len(incoming) == 1
    approved = await api.post(f"/v1/connection-requests/{incoming[0]['requestId']}/accept", headers=keyed(coach_headers), json={})
    assert approved.is_success, approved.text[:200]

    sam = next(p for p in (await api.get("/v1/players", headers=sam_headers)).json()["items"] if p["guardianUserId"] is None)
    class_session = next(s for s in sessions if s["offeringId"] == weekly.json()["offering"]["id"])
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(sam_headers),
        json={"sessionId": class_session["id"], "playerIds": [sam["id"]], "method": "venmo"},
    )
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(sam_headers), json={"method": "venmo"})
    assert sent.is_success, sent.text[:200]
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=keyed(coach_headers), json={})
    assert paid.is_success, paid.text[:200]
    money = await api.get("/v1/coach/money/summary", headers=coach_headers)
    assert money.json()["paidOutsideCents"] == 4000, money.text[:300]

    live_session = next(s for s in sessions if s["offeringId"] == live.json()["offering"]["id"])
    live_booked = await api.post(
        "/v1/bookings",
        headers=keyed(sam_headers),
        json={"sessionId": live_session["id"], "playerIds": [sam["id"]], "method": "cash"},
    )
    assert live_booked.status_code == 201, live_booked.text[:300]
    live_starts = next(s for s in sessions if s["offeringId"] == live.json()["offering"]["id"])
    starts = datetime.fromisoformat(live_starts["startsAt"].replace("Z", "+00:00"))
    business_at((starts + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    attended = await api.put(f"/v1/coach/bookings/{live_booked.json()['booking']['id']}/attendance", headers=coach_headers, json={"outcome": "attended"})
    assert attended.is_success, attended.text[:200]

    preview = await api.get(f"/v1/coach/days/{saturday}/cancel-preview", headers=coach_headers)
    assert preview.is_success, preview.text[:200]
    rained = await api.post(f"/v1/coach/days/{saturday}/cancel", headers=keyed(coach_headers), json={"reason": "Rain", "version": preview.json()["version"]})
    assert rained.is_success, rained.text[:200]
    assert rained.json()["message"] == "Cancelled. Everyone is told."
    month = await api.get(f"/v1/coach/money/months/{today:%Y-%m}", headers=coach_headers)
    assert month.status_code == 200 and month.json()["paidOutsideCents"] == 4000, month.text[:300]

    [row] = await database.query(
        "SELECT (SELECT count(*) FROM bookings WHERE provider_id = $1 AND status = 'cancelled') AS cancelled,"
        " (SELECT status FROM bookings WHERE id = $2) AS live_status",
        [provider_id, live_booked.json()["booking"]["id"]],
    )
    assert (row["cancelled"], row["live_status"]) == (1, "attended")
