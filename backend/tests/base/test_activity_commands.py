import json
import os
import uuid
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.activity import sink as activity_sink
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session
from app.main import app
from tests import world
from tests.coverage import recorded


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OTP_CODE": "123456",
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }


async def _command_rows() -> list[dict]:
    await activity_sink.flush_activity()
    return await db.db.query(
        "SELECT name, user_id, session_id, request_id, duration_ms AS ms, ok, code, app_version, props FROM activity_log WHERE kind = 'command' ORDER BY id"
    )


async def test_request_writes_one_row_with_who_where_how_long_and_ids(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    person = await world.player("Maya Chen")
    session = await create_session(db.db, person["userId"], "app")
    session_id = str(uuid.uuid4())
    request_id = str(uuid.uuid4())
    action_id = str(uuid.uuid4())
    response = await api.get(
        "/v1/me/account",
        headers={
            "authorization": f"Bearer {session['token']}",
            "x-vamo-session": session_id,
            "x-request-id": request_id,
            "x-vamo-action": action_id,
            "x-vamo-app": "ios/1.0 (iOS 26.1)",
        },
    )
    assert response.status_code == 200, response.text
    [row] = await _command_rows()
    assert row["user_id"] == person["userId"]
    assert row["session_id"] == session_id
    assert row["request_id"] == request_id
    assert row["ok"] is True
    assert row["app_version"] == "ios/1.0 (iOS 26.1)"
    assert row["props"] == {"action": action_id}
    assert row["ms"] is not None and row["ms"] >= 0


async def test_failed_request_keeps_code_reason_and_field_never_message_or_input(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    made = await ensure_actor(db.db, {"id": "usr_unverified1", "email": "unverified1@example.com", "name": "Sam Lee"})
    session = await create_session(db.db, made["userId"], "app")
    coach = await world.coach()
    lesson = await world.lesson(coach, capacity=4)
    [session_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    refused = await api.post("/v1/bookings", headers={"authorization": f"Bearer {session['token']}"}, json={"sessionId": session_row["id"]})
    assert refused.status_code == 403, refused.text
    [row] = await _command_rows()
    assert (row["ok"], row["code"]) == (False, "forbidden")
    assert row["props"].get("reason") == "phone_not_verified"
    assert session_row["id"] not in json.dumps(row)


async def test_sign_in_steps_are_bare_rows_with_no_input(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        phone = "+14155550121"
        assert (await api.post("/v1/auth/start", json={"phone": phone})).status_code == 200
        await api.post("/v1/auth/codes", json={"phone": phone, "intent": "signUp"})
        token = (await api.post("/v1/auth/codes/verify", json={"phone": phone, "code": "123456", "intent": "signUp"})).json()["completionToken"]
        signed = await api.post(
            "/v1/auth/sign-up",
            json={"completionToken": token, "displayName": "Sina Bare", "password": "a-long-pass-phrase-9"},
        )
        assert signed.status_code == 201, signed.text
        settings.override({**_fixture_env(), "LOG_SINK": "table"})
        activity_sink._rows.clear()
        wrong = await api.post("/v1/auth/sign-in", json={"phone": phone, "password": "not-the-password-1"})
        assert wrong.status_code in (400, 401), wrong.text
        right = await api.post("/v1/auth/sign-in", json={"phone": phone, "password": "a-long-pass-phrase-9"})
        assert right.status_code in (200, 201), right.text
        rows = await _command_rows()
        assert [(r["ok"], r["user_id"]) for r in rows] == [(False, None), (True, None)]
        assert all(r["props"] == {} for r in rows if r["ok"])
        assert phone not in json.dumps(rows) and "a-long-pass-phrase-9" not in json.dumps(rows)
    finally:
        settings.override(None)


async def test_nothing_is_written_when_logging_is_off(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "off")
    activity_sink._rows.clear()
    person = await world.player("Off Person")
    session = await create_session(db.db, person["userId"], "app")
    assert (await api.get("/v1/me/account", headers={"authorization": f"Bearer {session['token']}"})).status_code == 200
    assert activity_sink._rows == []
    assert await _command_rows() == []
