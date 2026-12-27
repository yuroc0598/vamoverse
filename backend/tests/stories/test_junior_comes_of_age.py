import httpx

from app.core import clock, db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _reviewed_juniors_coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    court = (await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})).json()
    [row] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    filed = await api.post("/v1/coach/safety-check", headers=keyed(coach_headers), json={"method": "background_check", "reference": "CHK-1"})
    assert filed.status_code == 204, filed.text[:200]
    admin_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Dana Admin"), "Dana Admin")
    [admin] = await db.db.query("SELECT id FROM users WHERE display_name = 'Dana Admin'")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [admin["id"]])
    decision = await api.post(f"/v1/admin/safety-checks/{row['id']}/review", headers=keyed(admin_headers), json={"approve": True})
    assert decision.status_code == 204, decision.text[:200]
    return coach_headers, court["id"]


async def _session_for(
    api: httpx.AsyncClient, database: db.Db, coach_headers: dict[str, str], court_id: str, title: str, day: str, audience: dict[str, str]
) -> str:
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": title,
            "capacity": 8,
            "priceCents": 0,
            "methods": [],
            "courtId": court_id,
            "startDate": day,
            "startTime": "10:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
            **audience,
        },
    )
    assert offered.is_success, offered.text[:300]
    [found] = await database.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offered.json()["offering"]["id"]]
    )
    return found["id"]


async def test_a_junior_grows_up_and_joins_the_adults(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, court_id = await _reviewed_juniors_coach(api)
    kids_session = await _session_for(api, database, coach_headers, court_id, "Kids Clinic", world.in_days(10), {"audience": "all"})
    adults_session = await _session_for(api, database, coach_headers, court_id, "Adults Night", world.in_days(32), {})

    mom_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    made = await api.post(
        "/v1/players",
        headers=keyed(mom_headers),
        json={"displayName": "Zoe Chen", "birthYear": clock.now().year - 17, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
    )
    assert made.is_success, made.text[:200]
    zoe = made.json()["id"]

    yes = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": kids_session, "playerIds": [zoe], "method": "cash"})
    assert yes.status_code == 201, yes.text[:300]
    no = await api.post("/v1/bookings", headers=keyed(mom_headers), json={"sessionId": adults_session, "playerIds": [zoe], "method": "cash"})
    assert no.status_code == 403, no.text[:300]

    grown_headers = await onboard_player(api, await signup(api, fresh_phone(), "Zoe Chen"), "Zoe Chen")
    [grown] = (await api.get("/v1/players", headers=grown_headers)).json()["items"]
    assert grown["guardianUserId"] is None
    joined = await api.post("/v1/bookings", headers=keyed(grown_headers), json={"sessionId": adults_session, "playerIds": [grown["id"]], "method": "cash"})
    assert joined.status_code == 201, joined.text[:300]
