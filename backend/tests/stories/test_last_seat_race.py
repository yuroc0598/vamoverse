from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_the_last_seat_goes_to_one_of_two(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "One Seat Clinic",
            "audience": "adults",
            "capacity": 1,
            "priceCents": 0,
            "methods": [],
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

    first_headers = await onboard_player(api, await signup(api, fresh_phone(), "First Player"), "First Player")
    [first] = (await api.get("/v1/players", headers=first_headers)).json()["items"]
    second_headers = await onboard_player(api, await signup(api, fresh_phone(), "Second Player"), "Second Player")
    [second] = (await api.get("/v1/players", headers=second_headers)).json()["items"]

    first_booked = await api.post("/v1/bookings", headers=keyed(first_headers), json={"sessionId": session_id, "playerIds": [first["id"]], "method": "cash"})
    assert first_booked.status_code == 201, first_booked.text[:300]
    second_booked = await api.post("/v1/bookings", headers=keyed(second_headers), json={"sessionId": session_id, "playerIds": [second["id"]], "method": "cash"})
    assert second_booked.status_code == 201, second_booked.text[:300]
    assert second_booked.json()["booking"]["status"] == "waitlisted"
