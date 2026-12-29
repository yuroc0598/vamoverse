import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import coach, player
from tests.stories.test_find_search import invite_code, make_camp
from tests.stories.test_progress_focus import lessons_of


async def camp_with_plan(api: httpx.AsyncClient, coach_headers: dict, **extra) -> tuple[str, dict]:
    start = world.in_days(10)
    end = world.in_days(12)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "audience": "adults",
            "methods": [],
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole camp", "priceCents": 0}],
            **extra,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.status_code in (200, 201), published.text[:300]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    return event_id, detail


async def register(api: httpx.AsyncClient, headers: dict, event_id: str, option_id: str, player_id: str) -> dict:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["registration"]


async def test_camp_days_count_with_absent_and_withdrawn(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    d10 = world.in_days(10)
    d11 = world.in_days(11)
    event_id, detail = await camp_with_plan(
        api,
        teacher_headers,
        options=[{"label": "Whole camp", "priceCents": 0}, {"label": "First day", "priceCents": 0, "dates": [d10]}],
        dayPlan=[{"date": d10, "skills": ["serve", "volley"]}, {"date": d11, "skills": ["serve"]}],
    )
    assert [d["skills"] for d in detail["days"]] == [["serve", "volley"], ["serve"], []]
    day1, day2, day3 = detail["days"]
    planned = await api.put(f"/v1/host/events/{event_id}/days/{day3['id']}/plan", headers=teacher_headers, json={"skills": ["strategy"]})
    assert planned.json() == {"dayId": day3["id"], "skills": ["strategy"], "text": "Strategy"}
    maya, maya_headers = await player("Maya Chen")
    sam, sam_headers = await player("Sam Lee")
    lee, lee_headers = await player("Lee Park")
    whole = next(o["id"] for o in detail["options"] if o["label"] == "Whole camp")
    first = next(o["id"] for o in detail["options"] if o["label"] == "First day")
    maya_reg = await register(api, maya_headers, event_id, whole, maya["playerId"])
    await register(api, sam_headers, event_id, first, sam["playerId"])
    lee_reg = await register(api, lee_headers, event_id, whole, lee["playerId"])
    assert maya_reg["status"] == "confirmed"
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' WHERE id = ANY($1)",
        [[day1["id"], day2["id"]]],
    )
    await db.db.query(
        "INSERT INTO event_attendance (registration_id, event_day_id, status) VALUES ($1, $2, 'absent'), ($1, $3, 'present')",
        [maya_reg["id"], day2["id"], day1["id"]],
    )
    await db.db.query("UPDATE event_registrations SET status = 'withdrawn' WHERE id = $1", [lee_reg["id"]])
    assert await lessons_of(api, maya_headers, maya["playerId"]) == {
        "forehand": 0,
        "backhand": 0,
        "serve": 1,
        "return": 0,
        "volley": 1,
        "footwork": 0,
        "strategy": 0,
        "mental": 0,
    }
    assert (await lessons_of(api, sam_headers, sam["playerId"]))["serve"] == 1
    assert (await lessons_of(api, sam_headers, sam["playerId"]))["volley"] == 1
    assert (await lessons_of(api, sam_headers, sam["playerId"]))["strategy"] == 0
    assert (await lessons_of(api, lee_headers, lee["playerId"]))["serve"] == 0
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [day1["id"]])
    assert (await lessons_of(api, maya_headers, maya["playerId"]))["serve"] == 0
    assert (await lessons_of(api, maya_headers, maya["playerId"]))["volley"] == 0


async def test_camp_day_plan_update_and_view(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    d10 = world.in_days(10)
    d11 = world.in_days(11)
    event_id, _ = await camp_with_plan(api, teacher_headers, dayPlan=[{"date": d11, "skills": ["mental"]}])
    updated = await api.patch(f"/v1/host/events/{event_id}", headers=teacher_headers, json={"dayPlan": [{"date": d10, "skills": ["return", "serve"]}]})
    assert updated.status_code == 200, updated.text[:300]
    days = (await api.get(f"/v1/host/events/{event_id}", headers=teacher_headers)).json()["days"]
    assert [d["skills"] for d in days] == [["serve", "return"], ["mental"], []]
    public = await api.get(f"/v1/events/{event_id}", headers=teacher_headers)
    assert public.status_code == 200, public.text[:300]
    assert [d["skills"] for d in public.json()["days"]] == [["serve", "return"], ["mental"], []]
    bad = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=teacher_headers,
        json={"dayPlan": [{"date": world.in_days(40), "skills": ["serve"]}]},
    )
    assert bad.json()["error"]["details"]["reason"] == "day_invalid"


async def test_camp_day_plan_creator_only(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    event_id, detail = await camp_with_plan(api, teacher_headers)
    _, sam_headers = await coach("Sam Okafor")
    sam = (await api.get("/v1/auth/session", headers=sam_headers)).json()
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(teacher_headers), json={"userId": sam["userId"]})
    assert invited.status_code == 201, invited.text[:300]
    answered = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(sam_headers), json={"accept": True})
    assert answered.status_code == 204, answered.text[:200]
    refused = await api.put(f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/plan", headers=sam_headers, json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "creator_only"
    _, stranger_headers = await player("Stranger")
    refused = await api.put(f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/plan", headers=stranger_headers, json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    other_id, other_detail = await camp_with_plan(api, teacher_headers)
    refused = await api.put(f"/v1/host/events/{event_id}/days/{other_detail['days'][0]['id']}/plan", headers=teacher_headers, json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    assert other_id is not None
    planned = await api.put(f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/plan", headers=teacher_headers, json={"skills": ["serve"]})
    assert planned.json() == {"dayId": detail["days"][0]["id"], "skills": ["serve"], "text": "Serve"}
    start = world.in_days(10)
    bad_match = await api.post(
        "/v1/host/events",
        headers=keyed(teacher_headers),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Open",
            "audience": "adults",
            "methods": [],
            "capacity": 16,
            "schedule": {"startDate": start, "endDate": start, "startTime": "09:00", "endTime": "17:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Singles", "priceCents": 0}],
            "dayPlan": [{"date": start, "skills": ["serve"]}],
        },
    )
    assert bad_match.json()["error"]["details"]["reason"] == "match_no_plan"


async def set_level(api: httpx.AsyncClient, headers: dict, player_id: str, skill: str, tier: int | float | None) -> httpx.Response:
    return await api.put(f"/v1/coach/players/{player_id}/progress/{skill}", headers=headers, json={"tier": tier})


async def get_progress(api: httpx.AsyncClient, headers: dict, player_id: str) -> dict:
    got = await api.get(f"/v1/players/{player_id}/progress", headers=headers)
    assert got.status_code == 200, got.text[:300]
    return got.json()


async def join(api: httpx.AsyncClient, headers: dict, player_id: str, coach_headers: dict) -> None:
    joined = await api.post("/v1/me/coaches", headers=keyed(headers), json={"code": await invite_code(api, coach_headers), "playerId": player_id})
    assert joined.status_code in (200, 201), joined.text[:300]


async def test_coach_sets_level_history_kept(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, maya_headers, maya["playerId"], teacher_headers)
    _, other_headers = await coach("Sam Okafor")
    await join(api, maya_headers, maya["playerId"], other_headers)
    other = (await api.get("/v1/auth/session", headers=other_headers)).json()
    set_response = await set_level(api, teacher_headers, maya["playerId"], "serve", 3)
    assert set_response.status_code == 200, set_response.text[:300]
    body = set_response.json()
    assert body["canSetLevel"] is True
    assert body["tiers"] == [
        {"tier": 1, "label": "New"},
        {"tier": 2, "label": "Learning"},
        {"tier": 3, "label": "Solid"},
        {"tier": 4, "label": "Strong"},
        {"tier": 5, "label": "Excellent"},
    ]
    assert [a["skill"] for a in body["axes"]] == ["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]
    [serve] = [a for a in body["axes"] if a["skill"] == "serve"]
    assert serve["label"] == "Serve" and serve["tier"] == 3 and serve["tierLabel"] == "Solid"
    assert serve["setBy"] == {"name": "Alex Rivera"}

    assert re.match(r"^Alex Rivera · [A-Z][a-z]{2} \d{1,2}$", serve["setByText"])
    [forehand] = [a for a in body["axes"] if a["skill"] == "forehand"]
    assert forehand["tier"] is None and forehand["tierLabel"] == "No level yet"
    assert forehand["setBy"] is None and forehand["setAt"] is None and forehand["setByText"] is None
    assert forehand["lessons"] == 0 and forehand["lessonsText"] == "No lessons yet"
    again = await set_level(api, teacher_headers, maya["playerId"], "serve", 3)
    assert again.status_code == 200, again.text[:300]
    changed = await set_level(api, other_headers, maya["playerId"], "serve", 4)
    assert changed.status_code == 200, changed.text[:300]
    seen = await get_progress(api, maya_headers, maya["playerId"])
    assert seen["canSetLevel"] is False
    [serve] = [a for a in seen["axes"] if a["skill"] == "serve"]
    assert serve["tier"] == 4 and serve["tierLabel"] == "Strong" and serve["setBy"] == {"name": "Sam Okafor"}
    assert await db.db.query("SELECT tier, set_by_name AS name FROM skill_levels WHERE player_id = $1 ORDER BY set_at", [maya["playerId"]]) == [
        {"tier": 3, "name": "Alex Rivera"},
        {"tier": 4, "name": "Sam Okafor"},
    ]
    seen = await get_progress(api, teacher_headers, maya["playerId"])
    assert next(a for a in seen["axes"] if a["skill"] == "serve")["tier"] == 4
    assert other["userId"] is not None


async def test_level_tier_bounds(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, maya_headers, maya["playerId"], teacher_headers)
    for tier in (0, 6, 2.5, None):
        refused = await set_level(api, teacher_headers, maya["playerId"], "serve", tier)
        assert refused.status_code == 422, (tier, refused.text[:200])
    bad_skill = await set_level(api, teacher_headers, maya["playerId"], "lob", 2)
    assert bad_skill.status_code == 422, bad_skill.text[:200]


async def test_level_only_own_client_list(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, maya_headers, maya["playerId"], teacher_headers)
    _, other_headers = await coach("Sam Okafor")
    assert (await set_level(api, other_headers, maya["playerId"], "serve", 2)).status_code == 404
    assert (await api.get(f"/v1/players/{maya['playerId']}/progress", headers=other_headers)).status_code == 404
    removed = await api.delete(f"/v1/coach/clients/{maya['playerId']}", headers=teacher_headers)
    assert removed.status_code == 204, removed.text[:200]
    assert (await set_level(api, teacher_headers, maya["playerId"], "serve", 2)).status_code == 404


async def test_removed_kid_progress_read_only_for_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    _, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, dave_headers, kid.json()["id"], teacher_headers)
    set_response = await set_level(api, teacher_headers, kid.json()["id"], "serve", 3)
    assert set_response.status_code == 200, set_response.text[:300]
    removed = await api.delete(f"/v1/players/{kid.json()['id']}", headers=keyed(dave_headers))
    assert removed.status_code == 204, removed.text[:200]
    assert (await set_level(api, teacher_headers, kid.json()["id"], "serve", 4)).status_code == 404
    seen = await get_progress(api, teacher_headers, kid.json()["id"])
    [serve] = [a for a in seen["axes"] if a["skill"] == "serve"]
    assert serve["tier"] == 3 and serve["tierLabel"] == "Solid"
    assert seen["canSetLevel"] is False
    page = await api.get(f"/v1/coach/players/{kid.json()['id']}", headers=teacher_headers)
    assert page.json()["removed"] is True
    assert page.json()["progress"] == seen
    assert (await api.get(f"/v1/players/{kid.json()['id']}/progress", headers=dave_headers)).status_code == 404


async def test_progress_visible_to_family_and_coaches_only(api: httpx.AsyncClient, database: db.Db) -> None:
    _, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, dave_headers, kid.json()["id"], teacher_headers)
    set_response = await set_level(api, teacher_headers, kid.json()["id"], "footwork", 2)
    assert set_response.status_code == 200, set_response.text[:300]
    seen = await get_progress(api, dave_headers, kid.json()["id"])
    [footwork] = [a for a in seen["axes"] if a["skill"] == "footwork"]
    assert footwork["tier"] == 2 and footwork["tierLabel"] == "Learning"
    _, stranger_headers = await player("Stranger")
    assert (await api.get(f"/v1/players/{kid.json()['id']}/progress", headers=stranger_headers)).status_code == 404
    assert (await api.get("/v1/players/ply_nope/progress", headers=stranger_headers)).status_code == 404


async def test_person_page_carries_same_progress(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, maya_headers, maya["playerId"], teacher_headers)
    set_response = await set_level(api, teacher_headers, maya["playerId"], "volley", 5)
    assert set_response.status_code == 200, set_response.text[:300]
    page = await api.get(f"/v1/coach/players/{maya['playerId']}", headers=teacher_headers)
    seen = await get_progress(api, teacher_headers, maya["playerId"])
    assert page.json()["progress"] == seen
    [volley] = [a for a in page.json()["progress"]["axes"] if a["skill"] == "volley"]
    assert volley["tier"] == 5 and volley["tierLabel"] == "Excellent"


async def test_removed_player_progress_gone_from_person_page(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya Chen")
    _, teacher_headers = await coach("Alex Rivera")
    await join(api, maya_headers, maya["playerId"], teacher_headers)
    _, next_headers = await coach("Sam Okafor")
    await join(api, maya_headers, maya["playerId"], next_headers)
    set_response = await set_level(api, next_headers, maya["playerId"], "serve", 4)
    assert set_response.status_code == 200, set_response.text[:300]
    removed = await api.delete(f"/v1/coach/clients/{maya['playerId']}", headers=teacher_headers)
    assert removed.status_code == 204, removed.text[:200]
    page = await api.get(f"/v1/coach/players/{maya['playerId']}", headers=teacher_headers)
    assert page.json()["playerName"] == "Maya Chen"
    assert page.json()["progress"] is None
    other_page = await api.get(f"/v1/coach/players/{maya['playerId']}", headers=next_headers)
    [serve] = [a for a in other_page.json()["progress"]["axes"] if a["skill"] == "serve"]
    assert serve["tier"] == 4


async def test_progress_gating_roster_only_and_stranger(api: httpx.AsyncClient, database: db.Db) -> None:
    sam, sam_headers = await coach("Sam Rivera")
    both = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True})
    assert both.status_code == 200, both.text[:200]
    alex, alex_headers = await coach("Alex Rivera")
    ken, ken_headers = await player("Ken Ito")
    omar, _ = await player("Omar Haddad")
    hit = await world.lesson(
        sam,
        kind="hitting",
        title="Lesson",
        capacity=1,
        audience="all",
        methods=["cash"],
        priceCents=9000,
        startTime="16:00",
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [hit["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=keyed(ken_headers), json={"sessionId": row["id"], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    active_clients = await db.db.query(
        "SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2 AND status = 'active'", [sam["providerId"], ken["playerId"]]
    )
    assert active_clients != []
    seen = await get_progress(api, sam_headers, ken["playerId"])
    assert seen["canSetLevel"] is True
    assert len(seen["axes"]) > 0
    await db.db.query(
        "INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'join')"
        " ON CONFLICT (provider_id, player_id) DO UPDATE SET status = 'active'",
        [alex["providerId"], omar["playerId"]],
    )
    omar_seen = await get_progress(api, alex_headers, omar["playerId"])
    assert omar_seen["canSetLevel"] is True
    assert all(a["tier"] is None and a["lessons"] == 0 for a in omar_seen["axes"])
    assert (await api.get(f"/v1/players/{ken['playerId']}/progress", headers=alex_headers)).status_code == 404


async def test_camp_day_plan_unknown_day_is_not_found(api: httpx.AsyncClient, database: db.Db) -> None:

    _, teacher_headers = await coach("Day Planner")
    event_id = await make_camp(api, teacher_headers, "Plan Camp", "all", 10)
    missing = await api.put(f"/v1/host/events/{event_id}/days/evd_missing/plan", headers=teacher_headers, json={"skills": ["serve"]})
    assert missing.status_code == 404, missing.text[:200]


async def test_setting_same_level_twice_keeps_one_history_row(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Steady Coach")
    kid_holder, holder_headers = await player("Steady Parent")
    kid = await api.post(
        "/v1/players",
        headers=keyed(holder_headers),
        json={"displayName": "Steady Kid", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    [kid_id] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [kid_holder["userId"]])
    invite = await api.get("/v1/coach/invite-page", headers=teacher_headers)

    joined = await api.post(
        "/v1/me/coaches",
        headers=keyed(holder_headers),
        json={"code": re.search(r"invite=([0-9a-f]+)", invite.json()["inviteUrl"]).group(1), "playerId": kid_id["id"]},
    )
    assert joined.status_code in (200, 201), joined.text[:300]
    first = await api.put(f"/v1/coach/players/{kid_id['id']}/progress/serve", headers=teacher_headers, json={"tier": 2})
    assert first.status_code == 200, first.text[:300]
    second = await api.put(f"/v1/coach/players/{kid_id['id']}/progress/serve", headers=teacher_headers, json={"tier": 2})
    assert second.status_code == 200, second.text[:300]
    history = await db.db.query("SELECT count(*)::int AS n FROM skill_levels WHERE player_id = $1 AND skill = 'serve'", [kid_id["id"]])
    assert history[0]["n"] == 1
