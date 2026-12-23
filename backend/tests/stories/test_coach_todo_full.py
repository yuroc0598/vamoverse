import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_coach_todo_lists_everything_owed(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "C"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [prow] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, venmo_handle = 'alex-rivera' WHERE id = $1", [prow["id"]])
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "adults",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["venmo"],
            "courtId": court["id"],
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    [found] = await database.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offered.json()["offering"]["id"]]
    )
    session_id = found["id"]

    claim_headers = await onboard_player(api, await signup(api, fresh_phone(), "Claim Cal"), "Claim Cal")
    [claimer] = (await api.get("/v1/players", headers=claim_headers)).json()["items"]
    claimed = await api.post("/v1/bookings", headers=keyed(claim_headers), json={"sessionId": session_id, "playerIds": [claimer["id"]], "method": "venmo"})
    assert claimed.status_code == 201, claimed.text[:300]
    sent = await api.post(f"/v1/bookings/{claimed.json()['booking']['id']}/mark-sent", headers=keyed(claim_headers), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]

    owed_headers = await onboard_player(api, await signup(api, fresh_phone(), "Owe Owen"), "Owe Owen")
    [ower] = (await api.get("/v1/players", headers=owed_headers)).json()["items"]
    owed = await api.post("/v1/bookings", headers=keyed(owed_headers), json={"sessionId": session_id, "playerIds": [ower["id"]], "method": "venmo"})
    assert owed.status_code == 201, owed.text[:300]

    todo = await api.get("/v1/coach/todo", headers=coach_headers)
    assert todo.status_code == 200, todo.text[:300]
    body = todo.json()
    assert body is not None
    kinds = {row["kind"] for row in body["rows"]}
    assert "claim" in kinds
    assert "not_paid" in kinds
    for row in body["rows"]:
        assert {"kind", "text", "actionLabel", "href", "bookingId", "registrationId", "sessionId", "eventId"} <= set(row)

    [session_row] = await database.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offered.json()["offering"]["id"]]
    )
    roster = await api.get(f"/v1/coach/sessions/{session_row['id']}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:300]
