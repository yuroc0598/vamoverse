import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [row] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = $1)", [name])
    return coach_headers, court["id"], row["id"]


async def test_a_series_moves_one_date_and_the_player_moves_another(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, court_id, _ = await _card_coach(api)
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Thursday Night",
            "audience": "adults",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court_id,
            "startDate": start,
            "repeatWeekdays": [4],
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    offering_id = offered.json()["offering"]["id"]
    sessions = await database.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert len(sessions) >= 3

    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    [mom] = (await api.get("/v1/players", headers=mom_headers)).json()["items"]
    bookings = []
    for session in sessions[:2]:
        one = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": session["id"], "playerIds": [mom["id"]], "method": "card"})
        assert one.status_code == 201, one.text[:300]
        bookings.append(one.json()["booking"])
        checkout = await api.post(f"/v1/bookings/{one.json()['booking']['id']}/checkout", headers=keyed(mom_headers), json={"answer": "ok"})
        payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    glimpse = await api.post(f"/v1/coach/sessions/{sessions[0]['id']}/move-preview", headers=keyed(coach_headers), json={"startTime": "19:00"})
    assert glimpse.is_success, glimpse.text[:200]
    shifted = await api.post(f"/v1/coach/sessions/{sessions[0]['id']}/move", headers=keyed(coach_headers), json={"startTime": "19:00"})
    assert shifted.is_success, shifted.text[:200]
    answer = await api.post(f"/v1/bookings/{bookings[0]['id']}/answer-move", headers=keyed(mom_headers), json={"answer": "ok"})
    assert answer.status_code == 200, answer.text[:200]

    targets = await api.get(f"/v1/bookings/{bookings[1]['id']}/move-targets", headers=keyed(mom_headers))
    assert targets.is_success, targets.text[:200]
    moved = await api.post(f"/v1/bookings/{bookings[1]['id']}/move", headers=keyed(mom_headers), json={"sessionId": targets.json()["times"][0]["sessionId"]})
    assert moved.status_code == 200, moved.text[:300]
    assert moved.json()["booking"]["sessionId"] not in (bookings[0]["sessionId"], bookings[1]["sessionId"])
