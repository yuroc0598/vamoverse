from __future__ import annotations

import json

import httpx

from app.core import db
from app.main import app
from tests import world

ORIGIN = "http://localhost:3000"


def _post(path: str, body: object) -> httpx.Request:
    return httpx.Request(
        "POST",
        f"http://test{path}",
        headers={"content-type": "application/json", "origin": ORIGIN, "x-forwarded-host": "localhost:3000"},
        content=json.dumps(body),
    )


def _get(path: str) -> httpx.Request:
    return httpx.Request("GET", f"http://test{path}")


async def _through(request: httpx.Request) -> tuple[int, object]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.send(request)
        try:
            return response.status_code, response.json()
        except ValueError:
            return response.status_code, response.text


async def test_kill_switch_refuses_connector_routes(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    await world.player()
    for request in (
        _get("/api/oauth/oauth2/authorize?client_id=x"),
        _post("/api/oauth/oauth2/register", {"client_name": "x"}),
        _get("/api/oauth/login?client_id=x"),
        _post("/api/oauth/oauth2/token", {}),
        _get("/api/assistant/consent?client_id=x"),
        _post("/api/assistant/consent", {"action": "deny", "clientId": "x"}),
        _get("/api/assistant/grants"),
        _post("/api/assistant/grants/revoke", {"clientId": "x"}),
        _post("/api/assistant/grants/revoke-all", {}),
        _get("/.well-known/oauth-protected-resource/api/mcp"),
        _post("/api/mcp/http", {"jsonrpc": "2.0", "id": 1, "method": "ping"}),
        _post("/api/mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}),
    ):
        status, body = await _through(request)
        assert status == 404, request.url.path
        assert body == {"error": "connector_off"}


async def test_kill_switch_writes_no_grants_while_off(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    user = await world.player()
    status, _ = await _through(_get("/api/oauth/login?client_id=x"))
    assert status == 404
    await _through(_post("/api/assistant/consent", {"action": "deny", "clientId": "x"}))
    rows = await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1", [user["userId"]])
    assert rows == []


async def test_kill_switch_bare_mcp_needs_token_when_on(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    status, _ = await _through(_post("/api/mcp", {"jsonrpc": "2.0", "id": 1, "method": "ping"}))
    assert status == 401
