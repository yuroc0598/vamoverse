import httpx
import pytest_asyncio

from app.core import db
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _safe_coach(name: str = "Alex Rivera") -> tuple[dict, dict]:
    coach = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    session = await open_session(db.db, coach["userId"], "app")
    return coach, {"authorization": f"Bearer {session['token']}"}


async def _booker(api: httpx.AsyncClient, name: str, user_id: str, phone: str) -> tuple[dict, dict]:
    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def _junior(api: httpx.AsyncClient, headers: dict, display_name: str, birth_date: str) -> str:
    added = await api.post(
        "/v1/players",
        headers=headers,
        json={"displayName": display_name, "birthDate": birth_date, "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert added.status_code == 201, added.text[:200]
    body = added.json()
    return body["id"] if "id" in body else body["player"]["id"]


async def _book(api: httpx.AsyncClient, headers: dict, session_id: str, extra: dict | None = None) -> httpx.Response:
    return await api.post("/v1/bookings", headers=headers, json={"sessionId": session_id, **(extra or {})})


async def _sessions(offering_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return [r["id"] for r in rows]


async def test_family_move_of_a_group_booking_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _headers = await _safe_coach()
    lesson = await world.lesson(coach, kind="group", capacity=4, priceCents=0, repeatWeekdays=[3, 4])
    ids = await _sessions(lesson["offering"]["id"])
    _maya, phone = await _booker(api, "Maya Chen", "usr_b311maya1", "+14155550181")
    made = await _book(api, phone, ids[0])
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": ids[1]})
    assert moved.status_code == 403, moved.text[:200]
    assert moved.json()["error"]["details"]["reason"] == "group_coach_only"


async def test_move_targets_list_only_same_offering_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _coach_headers = await _safe_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    first_day = world.in_days(2)
    second_day = world.in_days(3)
    group_a = await world.lesson(
        coach, title="Private A", kind="private", capacity=1, methods=["cash"], priceCents=9000, startTime="18:00", startDate=first_day, repeatWeekdays=[3, 4]
    )
    group_b = await world.lesson(
        coach, title="Private B", kind="private", capacity=1, methods=["cash"], priceCents=9000, startTime="19:30", startDate=second_day
    )
    a_ids = await _sessions(group_a["offering"]["id"])
    b_ids = await _sessions(group_b["offering"]["id"])
    _maya, phone = await _booker(api, "Maya Chen", "usr_b311maya2", "+14155550182")
    made = await _book(api, phone, a_ids[0], {"method": "cash"})
    assert made.status_code == 201, made.text[:300]
    targets = await api.get(f"/v1/bookings/{made.json()['booking']['id']}/move-targets", headers=phone)
    assert targets.status_code == 200, targets.text[:200]
    body = targets.json()
    assert body["allowed"] is True
    assert len(body["times"]) > 0

    async def offering_of(session_id: str) -> str:
        [row] = await db.db.query("SELECT offering_id AS o FROM sessions WHERE id = $1", [session_id])
        return row["o"]

    home = await offering_of(a_ids[0])
    for option in body["times"]:
        assert await offering_of(option["sessionId"]) == home
    assert b_ids[0] not in [option["sessionId"] for option in body["times"]]


async def _clash(api: httpx.AsyncClient) -> dict:
    coach, coach_headers = await _safe_coach()
    day = world.in_days(2)
    blocker_lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, startTime="18:00", startDate=day, repeatWeekdays=[3, 4])
    blocker_ids = await _sessions(blocker_lesson["offering"]["id"])
    target_lesson = await world.lesson(
        coach, kind="private", capacity=1, priceCents=0, startTime="18:00", startDate=day, levelSystem="ntrp", levelMin=3.5, levelMax=4.5, repeatWeekdays=[3, 4]
    )
    [target, *_] = await _sessions(target_lesson["offering"]["id"])
    holder = await world.player("Holder Person")
    _asker, asker_phone = await _booker(api, "Asker Person", "usr_b311asker", "+14155550183")
    [player] = await db.db.query("SELECT id, display_name FROM players WHERE user_id = $1", [holder["userId"]])
    [block] = await db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)"
        " SELECT 'bkg_block1', s.id, s.offering_id, s.provider_id, $2, $3, $4, 'confirmed', s.price_cents FROM sessions s WHERE s.id = $1 RETURNING id",
        [blocker_ids[0], player["id"], player["display_name"], holder["userId"]],
    )
    asked = await _book(api, asker_phone, target)
    assert asked.status_code == 201, asked.text[:300]
    assert asked.json()["booking"]["status"] == "requested"
    return {"coach_headers": coach_headers, "holder": holder, "blocker_ids": blocker_ids, "block_id": block["id"], "req_id": asked.json()["booking"]["id"]}


async def test_approve_is_refused_while_an_active_booking_holds_the_time(api: httpx.AsyncClient, database: db.Db) -> None:
    world_ids = await _clash(api)
    denied = await api.post(f"/v1/coach/bookings/{world_ids['req_id']}/approve", headers=world_ids["coach_headers"], json={})
    assert denied.status_code in (400, 403, 404, 409), denied.text[:200]


async def test_cancelled_bookings_do_not_block_approval(api: httpx.AsyncClient, database: db.Db) -> None:
    world_ids = await _clash(api)
    await db.db.query("UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [world_ids["block_id"]])
    done = await api.post(f"/v1/coach/bookings/{world_ids['req_id']}/approve", headers=world_ids["coach_headers"], json={})
    assert done.status_code in (200, 201), done.text[:300]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [world_ids["req_id"]])
    assert row["status"] == "confirmed"


async def test_moving_the_blocker_away_clears_the_conflict(api: httpx.AsyncClient, database: db.Db) -> None:
    world_ids = await _clash(api)
    holder = world_ids["holder"]
    holder_session = await open_session(db.db, holder["userId"], "app")
    holder_headers = {"authorization": f"Bearer {holder_session['token']}"}
    moved = await api.post(f"/v1/bookings/{world_ids['block_id']}/move", headers=holder_headers, json={"sessionId": world_ids["blocker_ids"][1]})
    assert moved.status_code in (200, 201), moved.text[:300]
    done = await api.post(f"/v1/coach/bookings/{world_ids['req_id']}/approve", headers=world_ids["coach_headers"], json={})
    assert done.status_code in (200, 201), done.text[:300]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [world_ids["req_id"]])
    assert row["status"] == "confirmed"


async def test_one_child_plus_one_spot_books_not_waitlists(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _headers = await _safe_coach()
    lesson = await world.lesson(coach, audience="juniors", capacity=1, startTime="15:00")
    [juniors] = await _sessions(lesson["offering"]["id"])
    _dave, phone = await _booker(api, "Dave Kim", "usr_b311dave6", "+14155550186")
    leo = await _junior(api, phone, "Leo", "2016-05-01")
    made = await _book(api, phone, juniors, {"playerIds": [leo]})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "confirmed"


async def test_a_party_bigger_than_the_open_seats_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _headers = await _safe_coach()
    lesson = await world.lesson(coach, kind="group", capacity=1, priceCents=0, audience="juniors")
    [session_id] = await _sessions(lesson["offering"]["id"])
    _dave, phone = await _booker(api, "Dave Kim", "usr_b311dave7", "+14155550187")
    noah = await _junior(api, phone, "Noah", "2015-04-01")
    leo = await _junior(api, phone, "Leo", "2016-05-01")
    first = await _book(api, phone, session_id, {"playerIds": [noah]})
    assert first.status_code == 201, first.text[:300]
    second = await _book(api, phone, session_id, {"playerIds": [noah, leo]})
    assert second.status_code in (400, 409), second.text[:200]
    assert second.json()["error"]["details"]["reason"] == "not_enough_spots"


async def test_names_the_ineligible_player(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _headers = await _safe_coach()
    lesson = await world.lesson(coach, audience="adults")
    [session_id] = await _sessions(lesson["offering"]["id"])
    dave, phone = await _booker(api, "Dave Kim", "usr_b311dave8", "+14155550188")
    leo = await _junior(api, phone, "Leo", "2016-05-01")
    [dave_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [dave["userId"]])
    refused = await _book(api, phone, session_id, {"playerIds": [leo, dave_player["id"]]})
    assert refused.status_code in (400, 403, 409, 422), refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "not_eligible"
    assert refused.json()["error"]["details"]["playerId"] == leo


async def test_rebooking_returns_the_existing_booking(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _headers = await _safe_coach()
    lesson = await world.lesson(coach, kind="group", capacity=4, priceCents=0, audience="juniors")
    [session_id] = await _sessions(lesson["offering"]["id"])
    _dave, phone = await _booker(api, "Dave Kim", "usr_b311dave9", "+14155550189")
    leo = await _junior(api, phone, "Leo", "2016-05-01")
    first = await _book(api, phone, session_id, {"playerIds": [leo]})
    assert first.status_code == 201, first.text[:300]
    second = await _book(api, phone, session_id, {"playerIds": [leo]})
    assert second.status_code == 201, second.text[:300]
    assert second.json()["booking"]["id"] == first.json()["booking"]["id"]


async def test_empty_move_picker_returns_no_times(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, coach_headers = await _safe_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    lesson = await world.lesson(coach, kind="private", capacity=1, methods=["cash"], priceCents=9000, startTime="18:00")
    [only] = await _sessions(lesson["offering"]["id"])
    _maya, phone = await _booker(api, "Maya Chen", "usr_b311maya10", "+14155550180")
    made = await _book(api, phone, only, {"method": "cash"})
    assert made.status_code == 201, made.text[:300]
    targets = await api.get(f"/v1/bookings/{made.json()['booking']['id']}/move-targets", headers=phone)
    assert targets.status_code == 200, targets.text[:200]
    assert targets.json()["allowed"] is True
    assert targets.json()["times"] == []
    assert coach_headers


async def test_move_targets_skip_booked_and_cancelled_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, coach_headers = await _safe_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    day = world.in_days(2)
    series = await world.lesson(coach, title="Clinic", kind="group", capacity=4, priceCents=0, startTime="18:00", startDate=day, repeatWeekdays=[3, 4, 5])
    ids = await _sessions(series["offering"]["id"])
    assert len(ids) >= 3
    _maya, phone = await _booker(api, "Maya Chen", "usr_b311maya11", "+14155550179")
    made = await _book(api, phone, ids[0])
    assert made.status_code == 201, made.text[:300]
    second = await _book(api, phone, ids[1])
    assert second.status_code == 201, second.text[:300]
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [ids[2]])
    targets = await api.get(f"/v1/bookings/{made.json()['booking']['id']}/move-targets", headers=phone)
    assert targets.status_code == 200, targets.text[:200]
    assert targets.json()["allowed"] is True
    listed = [t["sessionId"] for t in targets.json()["times"]]
    assert ids[1] not in listed
    assert ids[2] not in listed
    assert all("spot" in (t.get("spotsText") or "") for t in targets.json()["times"])
    assert coach_headers
