from __future__ import annotations

import httpx

from app.core import db
from app.core.activity import sink as activity_sink
from app.main import app


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def _batch(session_id: str, *names: str) -> dict:
    return {
        "source": "web",
        "sessionId": session_id,
        "events": [{"kind": "tap", "name": name} for name in names],
    }


async def _signed_in() -> tuple[httpx.AsyncClient, str]:
    client = await _client()
    response = await client.post(
        "/api/auth/dev",
        headers={"X-Vamo-Dev-Key": "test"},
        json={"email": "logger@example.com", "verify": False},
    )
    assert response.status_code == 200
    return client, response.json()["data"]["token"]


async def test_log_attributes_screens_to_the_signed_in_person(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    client, _ = await _signed_in()
    try:
        kept = await client.post("/api/log", headers={"Sec-Fetch-Site": "same-origin"}, json=_batch("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "home.open"))
        assert kept.status_code == 200
        assert kept.json() == {"data": {"kept": 1}}
        [row] = activity_sink._rows
        assert row["name"] == "home.open"
        assert row["sessionId"] == "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
        [user] = await db.db.query("SELECT id FROM users WHERE email = 'logger@example.com'")
        assert row["userId"] == user["id"]
    finally:
        await client.aclose()


async def test_log_keeps_anonymous_visitors_anonymous(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    async with await _client() as client:
        kept = await client.post("/api/log", headers={"Sec-Fetch-Site": "same-origin"}, json=_batch("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "home.open"))
        assert kept.status_code == 200
    [row] = activity_sink._rows
    assert row["userId"] is None


async def test_log_refuses_other_sites_and_answers_404_when_off(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    async with await _client() as client:
        denied = await client.post(
            "/api/log",
            headers={"Origin": "https://evil.test"},
            json=_batch("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "home.open"),
        )
        assert denied.status_code == 403
    monkeypatch.setenv("LOG_SINK", "off")
    async with await _client() as client:
        gone = await client.post("/api/log", headers={"Sec-Fetch-Site": "same-origin"}, json=_batch("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "home.open"))
        assert gone.status_code == 404


async def test_log_skips_unknown_kinds_but_keeps_the_batch(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    async with await _client() as client:
        kept = await client.post(
            "/api/log",
            headers={"Sec-Fetch-Site": "same-origin"},
            json=_batch("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "home.open", "no such thing !?!"),
        )
        assert kept.status_code == 200
        assert kept.json() == {"data": {"kept": 1}}
    assert [row["name"] for row in activity_sink._rows] == ["home.open"]
