import json
from typing import Any

from app.core import db
from app.domains.connector.mcp import protocol as mcp_protocol
from app.domains.connector.mcp.tools import run as tool_runner
from tests import world
from tests.connector.assistant import (
    _call,
    _client,
    _coach_token,
    _events,
    _oauth_user,
    _post,
    _register,
    _rpc,
    _token_for,
    _tokens,
    _verified_sample,
)


async def test_float_id_values(database: db.Db) -> None:
    _, coach_token = await _coach_token()
    actor = await world.player()
    token = await _token_for(actor, "read")
    async with await _client() as client:
        headers = {"content-type": "application/json", "authorization": f"Bearer {coach_token}"}
        batch = await client.post("/api/mcp", content='[{"method": "ping", "id": 2.0}]', headers=headers)
        assert batch.status_code == 200, batch.text
        assert _events(batch)[0]["id"] == 2
        single = await client.post("/api/mcp", content='{"jsonrpc": "2.0", "id": 1.0, "method": "ping"}', headers=headers)
        assert single.status_code == 200, single.text
        bad = await client.post(
            "/api/mcp",
            content='{"jsonrpc": "2.0", "id": 1.5, "method": "ping"}',
            headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        )
        assert bad.status_code == 400, bad.text


def test_protocol_error_shapes() -> None:
    assert mcp_protocol.rpc_error(-32601, "Method not found", 1)["error"]["code"] == -32601
    assert mcp_protocol.issue("string", ["params", "name"])["code"] == "invalid_type"
    assert isinstance(mcp_protocol.pretty([{"a": 1}]), str)
    assert mcp_protocol.is_error_result("boom", 1)["result"]["isError"] is True
    assert mcp_protocol.invalid_message(1).status_code == 400


async def test_mcp_wrong_content_type_is_415(database: db.Db) -> None:
    coach, token = await _coach_token()
    assert coach
    async with await _client() as client:
        response = await client.post("/api/mcp", content="{}", headers={"content-type": "text/plain", "authorization": f"Bearer {token}"})
        assert response.status_code == 415, response.text


async def test_mcp_invalid_json_is_400(database: db.Db) -> None:
    coach, token = await _coach_token()
    assert coach
    async with await _client() as client:
        response = await client.post("/api/mcp", content="{nope", headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
        assert response.status_code == 400, response.text


async def test_mcp_non_message_is_400(database: db.Db) -> None:
    coach, token = await _coach_token()
    assert coach
    async with await _client() as client:
        response = await client.post("/api/mcp", content="5", headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
        assert response.status_code == 400, response.text


async def test_mcp_empty_batch_is_400(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", {"name": "ping", "arguments": {}})
    assert response.status_code == 200
    async with await _client() as client:
        bad = await client.post("/api/mcp", content="[]", headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
        assert bad.status_code == 400, bad.text


async def test_mcp_bad_batch_item_is_400(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        for body in ('[{"method": 5}]', '[{"method": "ping", "params": []}]', '[{"method": "ping", "id": 1.5}]'):
            response = await client.post("/api/mcp", content=body, headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
            assert response.status_code == 400, (body, response.text)
            assert "invalid message" in response.text, (body, response.text)


async def test_mcp_unknown_method_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "frobnicate", {})
    assert response.status_code == 200, response.text
    assert _events(response)[0]["error"]["code"] == -32601
    assert "Method not found" in _events(response)[0]["error"]["message"]


async def test_mcp_initialize_needs_params(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "initialize", None)
    assert response.status_code == 400, response.text
    bad = await _call(token, "initialize", {"protocolVersion": "2025-11-25"})
    assert _events(bad)[0]["error"]["code"] == -32603
    good = await _call(token, "initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
    assert _events(good)[0]["result"]["protocolVersion"] == "2025-11-25"
    assert mcp_protocol.initialize_payload(None, 1)["error"]["code"] == -32603


async def test_mcp_call_needs_params(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", None)
    assert response.status_code == 400, response.text
    bad = await _call(token, "tools/call", {"name": 5, "arguments": []})
    assert _events(bad)[0]["error"]["code"] == -32602
    assert (await mcp_protocol.call_tool_payload({}, _verified_sample(), "", None, 1))["error"]["code"] == -32602


async def test_mcp_unknown_tool_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "tools/call", {"name": "nope_not_a_tool", "arguments": {}})
    assert _events(response)[0]["error"]["code"] == -32602


async def test_mcp_notification_is_202(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "notifications/ready", {})
    assert response.status_code == 202, response.text


async def test_mcp_call_without_id_is_202(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        response = await client.post(
            "/api/mcp",
            content=json.dumps({"jsonrpc": "2.0", "method": "ping"}),
            headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        )
        assert response.status_code == 202, response.text


async def test_mcp_batch_bool_id_is_400(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        response = await client.post(
            "/api/mcp", content='[{"method": "ping", "id": true}]', headers={"content-type": "application/json", "authorization": f"Bearer {token}"}
        )
        assert response.status_code == 400, response.text


async def test_mcp_batch_notifications_only_is_202(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        response = await client.post(
            "/api/mcp",
            content='[{"method": "notifications/ready"}]',
            headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        )
        assert response.status_code == 202, response.text


async def test_mcp_post_without_content_type_empty_is_415(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        response = await client.post("/api/mcp", content=b"", headers={"authorization": f"Bearer {token}"})
        assert response.status_code == 415, response.text


async def test_mcp_initialize_bad_client_info_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": "x"})
    assert _events(response)[0]["error"]["code"] == -32603


async def test_mcp_initialize_old_version_falls_back(database: db.Db) -> None:
    _, token = await _coach_token()
    response = await _call(token, "initialize", {"protocolVersion": "2000-01-01", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
    assert _events(response)[0]["result"]["protocolVersion"] == "2025-11-25"


async def test_mcp_list_hides_coach_tools_from_player(database: db.Db) -> None:
    player = await world.player()
    token = await _token_for(player)
    response = await _call(token, "tools/list", {})
    names = [item["name"] for item in _events(response)[0]["result"]["tools"]]
    assert "ping" in names
    assert "coach_schedule_list" not in names


async def test_mcp_call_list_arguments_is_error(database: db.Db) -> None:
    _, token = await _coach_token()
    async with await _client() as client:
        response = await client.post(
            "/api/mcp",
            content=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "ping", "arguments": [1]}}),
            headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        )
        assert _events(response)[0]["error"]["code"] == -32602


async def test_initialize_field_variants(database: db.Db) -> None:
    actor = await world.player()
    token = await _token_for(actor, "read")
    async with await _client() as client:
        base = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "clientInfo": {"name": "t", "version": "1"}}}
        for bad in ({"protocolVersion": 5}, {"clientInfo": {"name": 5, "version": "1"}}, {"clientInfo": {"name": "t", "version": 5}}):
            body = dict(base)
            body["params"] = {**base["params"], **bad}
            response = await client.post("/api/mcp", json=body, headers={"authorization": f"Bearer {token}"})
            assert response.status_code == 200, (bad, response.text)
            assert "isError" not in response.text or "Invalid initialize" in response.text, (bad, response.text)


async def test_mcp_non_dict_batch_item(database: db.Db) -> None:
    actor = await world.player()
    token = await _token_for(actor, "read")
    async with await _client() as client:
        response = await client.post("/api/mcp", content="[5]", headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
        assert response.status_code == 400, response.text


async def test_tool_crash_is_error_result(database: db.Db, monkeypatch: Any) -> None:

    async def _boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("boom")

    monkeypatch.setattr(tool_runner, "run_tool", _boom)
    actor = await world.player()
    verified = {
        "sub": actor["userId"],
        "userId": actor["userId"],
        "clientId": "cid",
        "clientName": None,
        "scopes": ["read"],
        "roles": ["player"],
        "providerId": None,
        "expiresAt": None,
    }
    message = {"method": "tools/call", "params": {"name": "ping", "arguments": {}}}
    outcome = await mcp_protocol.dispatch({}, {"db": db.db, "draftSecret": "x"}, verified, "tok", message, 1)
    assert outcome["result"]["isError"] is True
    assert "boom" in outcome["result"]["content"][0]["text"]


async def test_tool_call_without_grant_is_forbidden(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read write")
        await db.db.query("DELETE FROM assistant_grants WHERE user_id = $1 AND client_id = $2", [actor["userId"], client_id])
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), tokens["access_token"])
        assert response.status_code == 401, response.text


async def test_tool_call_for_minor_birth_is_refused(database: db.Db) -> None:
    young = await _oauth_user(await world.player("Young Tool Person"))
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, young, "read write")
        await db.db.query(
            "UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [young["userId"]]
        )
        response = await _post(client, _rpc("tools/call", {"name": "ping", "arguments": {}}), tokens["access_token"])
        assert response.status_code == 403, response.text
