import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def test_a_pack_is_bought_used_and_taken_back(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "Three privates", "credits": 3, "priceCents": 12000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    package_id = pack.json()["id"]

    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    [mom] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=keyed(player_headers), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [mine] = (await api.get("/v1/package-purchases", headers=player_headers)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{mine['id']}/mark-paid", headers=keyed(coach_headers), json={})
    assert (paid.status_code, paid.json()["purchase"]["status"]) == (200, "active")

    async def left() -> int:
        [credit] = (await api.get("/v1/credits", headers=player_headers)).json()["items"]
        return credit["creditsTotal"] - credit["creditsUsed"]

    assert await left() == 3

    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Court 1"})).json()
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Private",
            "audience": "adults",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["cash"],
            "acceptsCredits": True,
            "courtId": court["id"],
            "startDate": start,
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    [session_row] = await database.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offered.json()["offering"]["id"]]
    )
    session_id = session_row["id"]
    used = await api.post("/v1/bookings", headers=keyed(player_headers), json={"sessionId": session_id, "playerIds": [mom["id"]], "useCredit": True})
    assert used.status_code == 201, used.text[:300]
    assert await left() == 2

    undone = await api.post(f"/v1/bookings/{used.json()['booking']['id']}/cancel", headers=keyed(player_headers), json={})
    assert undone.status_code == 200, undone.text[:300]
    assert await left() == 3
