import json
import uuid

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.activity import sink as activity_sink
from app.core.activity.record import record_event
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.main import app
from tests import world
from tests.api.people import delete_account
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _rows() -> list[dict]:
    await activity_sink.flush_activity()
    return await db.db.query("SELECT kind, name, user_id, session_id, props FROM activity_log ORDER BY id")


async def _dave_headers(api: httpx.AsyncClient, name: str = "Dave Park", user_id: str = "usr_forgetdave1") -> tuple[dict, dict]:

    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    phone = world.new_phone()
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now(), onboarded_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    session = await open_session(db.db, made["userId"], "app")
    headers = {"authorization": f"Bearer {session['token']}"}
    level = await api.put("/v1/me/level", headers=headers, json={"playsTennis": True, "level": {"ntrp": 3.5}})
    assert level.status_code == 200, level.text[:200]
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def _add_junior(api: httpx.AsyncClient, headers: dict, display_name: str) -> dict:
    added = await api.post(
        "/v1/players",
        headers=headers,
        json={"displayName": display_name, "birthDate": "2015-04-02", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert added.status_code == 201, added.text[:200]
    return added.json()


async def test_delete_removes_the_persons_rows_their_kids_rows_and_their_sessions(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    coach = await world.coach()
    coach_session = await open_session(db.db, coach["userId"], "app")
    seen = await api.get("/v1/me/account", headers={"authorization": f"Bearer {coach_session['token']}"})
    assert seen.status_code == 200, seen.text[:200]
    dave, headers = await _dave_headers(api)
    session = str(uuid.uuid4())
    headers = {**headers, "x-vamo-session": session}
    added = await _add_junior(api, headers, "Mia Park")
    kid_id = added["id"] if "id" in added else added["player"]["id"]
    assert kid_id.startswith("ply_")
    await db.db.query("INSERT INTO activity_log (env, source, kind, name, session_id) VALUES ('test', 'ios', 'screen', 'find', $1)", [session])
    record_event({"source": "server", "name": "progress.level_set", "userId": coach["userId"], "props": {"playerId": kid_id}})
    record_event({"source": "server", "name": "invite.sent", "userId": coach["userId"], "props": {"playerIds": [kid_id, "ply_other"]}})
    await activity_sink.flush_activity()
    gone = await delete_account(api, headers)
    assert gone.status_code == 200, gone.text[:200]
    assert gone.json() == {"deleted": True}
    left = await _rows()
    assert not [r for r in left if r["user_id"] == dave["userId"] or r["session_id"] == session]
    assert not [r for r in left if kid_id in json.dumps(r["props"])]
    gone_rows = [(r["name"], r["user_id"], r["props"]) for r in left if r["name"] in ("v1.deleteAccount", "account.deleted")]
    assert gone_rows == [("v1.deleteAccount", None, {}), ("account.deleted", None, {})]
    assert [r for r in left if r["user_id"] == coach["userId"]]


async def test_remove_junior_removes_that_kids_rows_only(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    dave, headers = await _dave_headers(api, "Dave Park", "usr_forgetdave2")
    leo = await _add_junior(api, headers, "Leo Park")
    mia = await _add_junior(api, headers, "Mia Park")
    leo_id = leo["id"] if "id" in leo else leo["player"]["id"]
    mia_id = mia["id"] if "id" in mia else mia["player"]["id"]
    removed = await api.delete(f"/v1/players/{leo_id}", headers=headers)
    assert removed.status_code in (200, 204), removed.text[:200]
    left = await _rows()
    assert [r for r in left if leo_id in json.dumps(r["props"])] == []
    assert ("v1.removeJunior", dave["userId"]) in [(r["name"], r["user_id"]) for r in left]
    assert [r for r in left if (r["props"] or {}).get("playerId") == mia_id]
    assert [r for r in left if r["user_id"] == dave["userId"]]


async def test_delete_forgets_rows_that_name_the_person_or_kid_even_in_flight(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    coach = await world.coach()
    dave, headers = await _dave_headers(api, "Dave Park", "usr_forgetdave3")
    kid = await _add_junior(api, headers, "Mia Park")
    kid_id = kid["id"] if "id" in kid else kid["player"]["id"]
    record_event({"source": "server", "name": "booking.waitlisted", "userId": coach["userId"], "props": {"waitlistPlayerIds": [kid_id], "sessionId": "ses_1"}})
    record_event({"source": "server", "name": "booking.requested", "userId": coach["userId"], "props": {"requestPlayerIds": ["ply_other", kid_id]}})
    record_event({"source": "server", "name": "progress.level_set", "userId": coach["userId"], "props": {"playerId": kid_id}})
    dana, dana_headers = await _dave_headers(api, "Dana Cruz", "usr_forgetdana3")
    asked = await api.post("/v1/connection-requests", headers=dana_headers, json={"userId": dave["userId"], "note": "Hit Saturday?"})
    assert asked.status_code == 201, asked.text[:200]
    gone = await delete_account(api, headers)
    assert gone.json() == {"deleted": True}
    left = await _rows()
    assert [r for r in left if dave["userId"] in json.dumps(r["props"]) or kid_id in json.dumps(r["props"])] == []
    assert "connection.requested" not in [r["name"] for r in left]
    assert [r for r in left if r["user_id"] == dana["userId"]]


async def test_a_failed_clean_up_never_changes_the_answer_to_delete(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    dave, headers = await _dave_headers(api, "Dave Park", "usr_forgetdave4")
    await activity_sink.flush_activity()
    await db.db.query("ALTER TABLE activity_log RENAME TO activity_log_away")
    try:
        gone = await delete_account(api, headers)
        assert gone.json() == {"deleted": True}
    finally:
        await db.db.query("ALTER TABLE activity_log_away RENAME TO activity_log")
    [row] = await db.db.query("SELECT display_name FROM users WHERE id = $1", [dave["userId"]])
    assert row["display_name"] == "Deleted user"
    settings.override(None)
