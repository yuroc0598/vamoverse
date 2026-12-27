import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_an_account_is_deleted_with_open_bookings(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})

    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Saturday Clinic",
            "audience": "adults",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court["id"],
            "startDate": start,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    session_id = (await api.get("/v1/sessions", headers=coach_headers, params={"limit": 5})).json()["items"][0]["id"]

    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    [mom] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    booked = await api.post("/v1/bookings", headers=keyed(player_headers), json={"sessionId": session_id, "playerIds": [mom["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", booked.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    await api.post("/v1/me/account/delete/codes", headers=keyed(player_headers))
    proof = (await api.post("/v1/me/account/delete/codes/verify", headers=keyed(player_headers), json={"code": "000000"})).json()["proof"]
    refused = await api.post("/v1/me/account/delete", headers=keyed(player_headers), json={"confirm": "DELETE", "proof": proof})
    assert refused.status_code == 409, refused.text[:300]
    undone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(player_headers), json={})
    assert undone.status_code == 200, undone.text[:300]
    deleted = await api.post("/v1/me/account/delete", headers=keyed(player_headers), json={"confirm": "DELETE", "proof": proof})
    assert deleted.status_code == 200, deleted.text[:300]
    assert (await api.get("/v1/me", headers=player_headers)).status_code == 401
