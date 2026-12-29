import uuid

import httpx
import pytest_asyncio

from app.core import db
from app.core.activity import sink as activity_sink
from app.domains.accounts.service.sessions import create_session
from app.main import app
from tests import world
from tests.coverage import recorded

SITE = {"Sec-Fetch-Site": "same-origin"}


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def _rows() -> list[dict]:
    await activity_sink.flush_activity()
    return await db.db.query(
        "SELECT source, kind, name, user_id, session_id, request_id, screen, duration_ms AS ms, code, app_version, props"
        " FROM activity_log WHERE source IN ('ios', 'web') ORDER BY id"
    )


async def _signed_client() -> tuple[httpx.AsyncClient, dict]:
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    client = httpx.AsyncClient(transport=transport, base_url="http://test")
    person = await world.player("Maya Chen")
    session = await _session(person)
    return client, {"authorization": f"Bearer {session['token']}", **SITE}


async def _session(person: dict) -> dict:

    return await create_session(db.db, person["userId"], "app")


async def test_log_stores_screens_taps_and_errors_for_the_signed_in_person(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    client, headers = await _signed_client()
    try:
        session_id = str(uuid.uuid4())
        tap = str(uuid.uuid4())
        response = await client.post(
            "/api/log",
            headers=headers,
            json={
                "source": "ios",
                "sessionId": session_id,
                "appVersion": "ios/1.0 (iOS 26.1)",
                "events": [
                    {"kind": "screen", "name": "screen", "screen": "find", "durationMs": 1600, "props": {"id": "bkg_0123456789abcdef"}},
                    {"kind": "tap", "name": "find.coachCard", "screen": "find", "requestId": tap, "props": {"providerId": "pro_0123456789abcdef"}},
                    {"kind": "error", "name": "toast.error", "screen": "booking", "code": "payment_required", "props": {"reason": "card_declined"}},
                    {"kind": "tap", "name": "Maya Chen tapped"},
                ],
            },
        )
        assert response.json() == {"data": {"kept": 3}}
        rows = await _rows()
        assert [r["kind"] for r in rows] == ["screen", "tap", "error"]
        [screen, tapped, error] = rows
        assert screen["screen"] == "find" and screen["ms"] == 1600
        assert screen["app_version"] == "ios/1.0 (iOS 26.1)"
        assert screen["props"] == {"id": "bkg_0123456789abcdef"}
        assert tapped["name"] == "find.coachCard" and tapped["request_id"] == tap
        assert tapped["props"] == {"providerId": "pro_0123456789abcdef"}
        assert error["code"] == "payment_required" and error["props"] == {}
        assert {r["session_id"] for r in rows} == {session_id}
        [user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
        assert {r["user_id"] for r in rows} == {user["id"]}
    finally:
        await client.aclose()


async def test_log_keeps_anonymous_visitors_anonymous(database: db.Db, monkeypatch, api: httpx.AsyncClient) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    await api.post(
        "/api/log",
        headers=SITE,
        json={"source": "web", "sessionId": str(uuid.uuid4()), "events": [{"kind": "screen", "name": "screen", "screen": "signIn"}]},
    )
    [row] = await _rows()
    assert (row["user_id"], row["screen"]) == (None, "signIn")


async def test_log_refuses_other_sites_bad_batches_and_unknown_kinds(database: db.Db, monkeypatch, api: httpx.AsyncClient) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    ok = {"source": "web", "sessionId": str(uuid.uuid4()), "events": [{"kind": "tap", "name": "me.editName"}]}
    evil = await api.post("/api/log", headers={"origin": "https://evil.example"}, json=ok)
    assert evil.status_code == 403
    big = await api.post("/api/log", headers=SITE, json={**ok, "events": ok["events"] * 51})
    assert big.status_code == 400
    weird = await api.post("/api/log", headers=SITE, json={**ok, "events": [{"kind": "command", "name": "bookings.create"}]})
    assert weird.status_code == 400
    bad_session = await api.post("/api/log", headers=SITE, json={**ok, "sessionId": "not-a-session"})
    assert bad_session.status_code == 400
    broken = await api.post("/api/log", headers={**SITE, "content-type": "application/json"}, content="{nope")
    assert broken.status_code == 400
    assert await _rows() == []


async def test_log_answers_404_when_logging_is_off(database: db.Db, monkeypatch, api: httpx.AsyncClient) -> None:
    monkeypatch.setenv("LOG_SINK", "off")
    response = await api.post(
        "/api/log",
        headers=SITE,
        json={"source": "web", "sessionId": str(uuid.uuid4()), "events": [{"kind": "tap", "name": "me.editName"}]},
    )
    assert response.status_code == 404


async def test_log_limits_each_person_to_120_batches_a_minute(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    client, headers = await _signed_client()
    try:
        batch = {"source": "web", "sessionId": str(uuid.uuid4()), "events": [{"kind": "tap", "name": "me.editName"}]}
        for _ in range(120):
            response = await client.post("/api/log", headers={**headers, "x-forwarded-for": "10.0.0.9"}, json=batch)
            assert response.status_code == 200
        capped = await client.post("/api/log", headers={**headers, "x-forwarded-for": "10.0.0.9"}, json=batch)
        assert capped.status_code == 429
    finally:
        await client.aclose()
