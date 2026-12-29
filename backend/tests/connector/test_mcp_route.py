import json
from typing import Any

import httpx
import pytest

from app.core import db
from app.domains.connector.service import flag
from tests import world
from tests.connector.assistant import _client as _http_client
from tests.connector.assistant import _oauth_user, _register, _tokens


def _rpc(method: str, params: Any, rpc_id: Any = 1) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rpc_id, "method": method, "params": params}


async def _post(client: httpx.AsyncClient, body: Any, token: str | None = None) -> httpx.Response:
    headers = {"content-type": "application/json", "accept": "application/json, text/event-stream"}
    if token is not None:
        headers["authorization"] = f"Bearer {token}"
    return await client.post("/api/mcp", json=body, headers=headers)


def _events(response: httpx.Response) -> list[Any]:
    return [json.loads(line[6:]) for line in response.text.split("\n") if line.startswith("data: ")]


async def _token(actor: Any, scope: str = "read write") -> str:
    await _oauth_user(actor)
    async with await _http_client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, actor, scope)
        return body["access_token"]


async def test_mcp_route_challenges_missing_token_with_metadata(database: db.Db) -> None:
    async with await _http_client() as client:
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}))
        assert response.status_code == 401
        assert ".well-known/oauth-protected-resource/api/mcp" in (response.headers.get("www-authenticate") or "")


async def test_mcp_route_refuses_garbage_bearer(database: db.Db) -> None:
    async with await _http_client() as client:
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), "nope")
        assert response.status_code == 401


async def test_mcp_route_refuses_scope_without_read_and_audits_nothing(database: db.Db) -> None:
    player = await world.player()
    token = await _token(player)
    await db.db.query("UPDATE assistant_grants SET scopes = '{}' WHERE user_id = $1", [player["userId"]])
    async with await _http_client() as client:
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), token)
        assert response.status_code == 403
        assert "insufficient_scope" in f"{response.headers.get('www-authenticate')} {response.text}"
    [row] = await db.db.query("SELECT count(*) AS n FROM assistant_audit_log WHERE user_id = $1 AND status = 'denied'", [player["userId"]])
    assert row["n"] == 0


async def test_mcp_route_answers_ping_for_read_token(database: db.Db) -> None:
    coach = await world.coach()
    token = await _token(coach)
    async with await _http_client() as client:
        started = await _post(
            client,
            _rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}, "init"),
            token,
        )
        assert started.status_code == 200
        assert _events(started)[0]["result"]["serverInfo"]
        called = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}, "ping"), token)
        assert called.status_code == 200
        assert _events(called)[0]["result"]["content"] == [{"type": "text", "text": "pong"}]


async def test_mcp_route_refuses_minors_and_audits(database: db.Db) -> None:
    coach = await world.coach()
    token = await _token(coach)
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [coach["userId"]])
    async with await _http_client() as client:
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), token)
        assert response.status_code == 403
        assert response.json() == {"error": "minor_consent_required"}
    [row] = await db.db.query(
        "SELECT error_reason AS reason, status FROM assistant_audit_log WHERE user_id = $1 AND tool = 'mcp'",
        [coach["userId"]],
    )
    assert (row["reason"], row["status"]) == ("minor_consent_required", "denied")


async def test_mcp_protected_resource_metadata_names_issuer(database: db.Db) -> None:
    async with await _http_client() as client:
        response = await client.get("/.well-known/oauth-protected-resource/api/mcp")
        assert response.status_code == 200
        body = response.json()
        assert any(server.endswith("/api/oauth") for server in body["authorization_servers"])
        assert "/api/mcp" in body["resource"]


async def test_mcp_tools_list_filters_by_role(database: db.Db) -> None:
    coach = await world.coach()
    coach_token = await _token(coach)
    hitter = await world.hitter("Sam Hit")
    hitter_token = await _token(hitter)
    player = await world.player()
    player_token = await _token(player)
    parent = await world.player("Dave Parent")
    await world.junior(parent, "Kiddo", 2016)
    parent_token = await _token(parent)
    await db.db.query("UPDATE assistant_grants SET roles = '{parent}' WHERE user_id = $1", [parent["userId"]])

    async def listed(token: str) -> list[str]:
        async with await _http_client() as client:
            response = await _post(client, _rpc("tools/list", {}), token)
            assert response.status_code == 200
            return [t["name"] for t in _events(response)[0]["result"]["tools"]]

    coach_tools = await listed(coach_token)
    assert "ping" in coach_tools and "coach_schedule_list" in coach_tools
    assert not [t for t in coach_tools if t.startswith(("player_", "parent_", "hitter_"))]
    hitter_tools = await listed(hitter_token)
    assert "ping" in hitter_tools
    assert not [t for t in hitter_tools if t.startswith(("coach_", "player_", "parent_"))]
    player_tools = await listed(player_token)
    assert "ping" in player_tools and "player_lessons" in player_tools
    assert not [t for t in player_tools if t.startswith(("coach_", "parent_", "hitter_"))]
    parent_tools = await listed(parent_token)
    assert "ping" in parent_tools and "parent_children" in parent_tools
    assert not [t for t in parent_tools if t.startswith(("coach_", "player_", "hitter_"))]


async def test_connector_flag_on_off_and_default(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    assert flag.connector_off_response() is None
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    assert flag.connector_off_response() == {"error": "connector_off", "status": 404}
    monkeypatch.delenv("VAMO_CONNECTOR", raising=False)
    assert flag.connector_off_response() is None


async def test_connector_off_answers_404_on_mcp(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    async with await _http_client() as client:
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}))
        assert response.status_code == 404


async def test_mcp_bare_path_serves_all_methods(database: db.Db) -> None:
    async with await _http_client() as client:
        posted = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}))
        assert posted.status_code == 401
        got = await client.get("/api/mcp")
        assert got.status_code == 401
        deleted = await client.request("DELETE", "/api/mcp")
        assert deleted.status_code == 401
