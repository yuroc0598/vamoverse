import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _coach_with_card_lesson(api: httpx.AsyncClient, window_hours: int) -> tuple[dict, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "C"})).json()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    [prow] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await db.db.query("UPDATE providers SET cancel_window_hours = $2 WHERE id = $1", [prow["id"], window_hours])
    filed = await api.post("/v1/coach/safety-check", headers=keyed(coach_headers), json={"method": "background_check", "reference": "CHK-1"})
    assert filed.status_code == 204
    admin_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Dana Admin"), "Dana Admin")
    [admin] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Admin'")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["id"]])
    assert (await api.post(f"/v1/admin/safety-checks/{prow['id']}/review", headers=keyed(admin_headers), json={"approve": True})).status_code == 204
    start = (date.today() + timedelta(days=2)).isoformat()
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Weekly Private",
            "audience": "adults",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["card"],
            "courtId": court["id"],
            "startDate": start,
            "repeatWeekdays": [date.fromisoformat(start).isoweekday() % 7],
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    return coach_headers, offered.json()["offering"]["id"]


async def test_single_held_lesson_charged_now_books(api: httpx.AsyncClient, database: db.Db) -> None:
    _, offering_id = await _coach_with_card_lesson(api, 72)
    weeks = await database.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert len(weeks) >= 1
    card_headers = await onboard_player(api, await signup(api, fresh_phone(), "Card Pam"), "Card Pam")
    [card_player] = (await api.get("/v1/players", headers=card_headers)).json()["items"]
    series = await api.post(
        "/v1/bookings",
        headers=keyed(card_headers),
        json={
            "sessionId": weeks[0]["id"],
            "playerIds": [card_player["id"]],
            "method": "card",
            "repeat": {"untilDate": weeks[0]["starts_at"].date().isoformat()},
        },
    )
    assert series.status_code == 201, series.text[:300]
