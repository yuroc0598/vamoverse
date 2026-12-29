import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup
from tests.stories.people import card_coach


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> str:
    start = world.in_days(20)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Cohost Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(21), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 20000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["event"]["id"]


async def test_only_coaches_host_and_blocks_stay_quiet(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id = await _camp(api, coach_headers)
    [coach] = await database.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")

    maya_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    [maya] = await database.query("SELECT id, email FROM users WHERE display_name = 'Maya Chen'")
    invite = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": maya["id"]})
    assert invite.json()["status"] == "invited"
    refused = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(maya_headers), json={"accept": True})
    assert refused.json()["error"]["details"]["reason"] == "not_a_coach"

    hidden_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Hidden Coach"), "Hidden Coach")
    [hidden] = await database.query("SELECT id, email FROM users WHERE display_name = 'Hidden Coach'")
    await api.patch("/v1/me/account", headers=hidden_headers, json={"findVisibility": "none"})
    masked = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": hidden["id"]})
    assert masked.json()["userId"] is None and masked.json()["status"] == "invited"
    notices = await database.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'event.host_invited'")
    assert notices[0]["n"] == 2

    blocker_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Blocking Coach"), "Blocking Coach")
    _ = blocker_headers
    [blocker] = await database.query("SELECT id FROM users WHERE display_name = 'Blocking Coach'")
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker["id"], coach["id"]])
    quiet = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach_headers), json={"userId": blocker["id"]})
    assert quiet.json()["status"] == "invited"
    assert await database.query("SELECT 1 FROM event_hosts WHERE user_id = $1", [blocker["id"]]) == []
    assert await database.query("SELECT 1 FROM notifications WHERE user_id = $1", [blocker["id"]]) == []
    _ = (maya, hidden)
