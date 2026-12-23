import json as stdlib_json
from typing import Any

from fastapi import Response

from app.core import json as codec
from app.core.errors import AppError
from app.domains.connector.mcp.tools import run as tool_runner
from app.domains.connector.mcp.tools.catalog import LIST_SCHEMAS, PING_DESCRIPTION, PING_SCHEMA, TOOL_ROLES
from app.domains.connector.mcp.tools.player import player_tool_error
from app.domains.connector.types import McpToolDeps, VerifiedToken

PROTOCOL_VERSION = "2025-11-25"
KNOWN_PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07")
SERVER_NAME = "mcp-typescript server on vercel"
SERVER_VERSION = "0.1.0"


def sse(payloads: list[dict[str, Any]]) -> Response:
    body = "".join(f"event: message\ndata: {codec.text(payload)}\n\n" for payload in payloads)
    return Response(body, headers={"content-type": "text/event-stream", "cache-control": "no-cache, no-transform"})


def json_rpc(status: int, payload: dict[str, Any]) -> Response:
    return Response(codec.dumps(payload), status, media_type="application/json")


def rpc_error(code: int, message: str, rpc_id: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rpc_id, "error": {"code": code, "message": message}}


def rpc_result(result: Any, rpc_id: Any) -> dict[str, Any]:
    return {"result": result, "jsonrpc": "2.0", "id": rpc_id}


def issue(expected: str, path: list[str]) -> dict[str, Any]:
    return {"expected": expected, "code": "invalid_type", "path": path, "message": "Check this field."}


def pretty(issues: list[dict[str, Any]]) -> str:
    return stdlib_json.dumps(issues, indent=2)


def normalize_id(raw: Any) -> tuple[Any, bool]:
    if isinstance(raw, bool):
        return None, False
    if isinstance(raw, str):
        return raw, True
    if isinstance(raw, int):
        return raw, True
    if isinstance(raw, float):
        if raw.is_integer():
            return int(raw), True
        return raw, False
    if raw is None:
        return None, False
    return None, False


def invalid_message(rpc_id: Any) -> Response:
    return json_rpc(400, rpc_error(-32600, "Bad Request: the request body is not a valid JSON-RPC message", rpc_id))


def is_error_result(text: str, rpc_id: Any) -> dict[str, Any]:
    return rpc_result({"content": [{"type": "text", "text": text}], "isError": True}, rpc_id)


async def call_tool_payload(
    deps: McpToolDeps,
    verified: VerifiedToken,
    token: str,
    params: dict[str, Any] | None,
    rpc_id: Any,
) -> dict[str, Any]:
    if params is None:
        return rpc_error(-32602, f"Invalid tools/call request: {pretty([issue('object', ['params'])])}", rpc_id)
    issues: list[dict[str, Any]] = []
    name = params.get("name")
    if not isinstance(name, str):
        issues.append(issue("string", ["params", "name"]))
    if "arguments" in params:
        args = params["arguments"]
        if not isinstance(args, dict):
            issues.append(issue("record", ["params", "arguments"]))
    else:
        args = {}
    if issues:
        return rpc_error(-32602, f"Invalid tools/call request: {pretty(issues)}", rpc_id)
    assert isinstance(name, str)
    outcome = await tool_runner.run_tool(deps, verified, token, name, args)
    if "rpcError" in outcome:
        code, message = outcome["rpcError"]
        return rpc_error(code, message, rpc_id)
    if "isError" in outcome:
        return is_error_result(outcome["isError"], rpc_id)
    if "playerError" in outcome:
        return rpc_result(player_tool_error(outcome["playerError"]), rpc_id)
    return rpc_result({"content": [{"type": "text", "text": outcome["ok"]}]}, rpc_id)


def initialize_payload(params: dict[str, Any] | None, rpc_id: Any) -> dict[str, Any]:
    if params is None:
        return rpc_error(-32603, pretty([issue("object", ["params"])]), rpc_id)
    issues: list[dict[str, Any]] = []
    if not isinstance(params.get("protocolVersion"), str):
        issues.append(issue("string", ["params", "protocolVersion"]))
    capabilities = params.get("capabilities")
    if not isinstance(capabilities, dict):
        issues.append(issue("object", ["params", "capabilities"]))
    client = params.get("clientInfo")
    if not isinstance(client, dict):
        issues.append(issue("object", ["params", "clientInfo"]))
    else:
        if not isinstance(client.get("name"), str):
            issues.append(issue("string", ["params", "clientInfo", "name"]))
        if not isinstance(client.get("version"), str):
            issues.append(issue("string", ["params", "clientInfo", "version"]))
    if issues:
        return rpc_error(-32603, pretty(issues), rpc_id)
    requested_version = params.get("protocolVersion")
    version = requested_version if requested_version in KNOWN_PROTOCOL_VERSIONS else PROTOCOL_VERSION
    return rpc_result(
        {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": True}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
        },
        rpc_id,
    )


def list_payload(registry: dict[str, Any], verified: VerifiedToken, rpc_id: Any) -> dict[str, Any]:
    roles = set(verified["roles"])
    tools = [{"name": "ping", "description": PING_DESCRIPTION, "inputSchema": PING_SCHEMA}]
    for name in registry:
        allowed = TOOL_ROLES.get(name, [])
        if not any(role in roles for role in allowed):
            continue
        tools.append({"name": name, "description": registry[name]["description"], "inputSchema": LIST_SCHEMAS[name]})
    return rpc_result({"tools": tools}, rpc_id)


async def dispatch(
    registry: dict[str, Any],
    deps: McpToolDeps,
    verified: VerifiedToken,
    token: str,
    message: dict[str, Any],
    rpc_id: Any,
) -> dict[str, Any]:
    method = message["method"]
    params = message.get("params")
    if method == "initialize":
        return initialize_payload(params, rpc_id)
    if method == "ping":
        return rpc_result({}, rpc_id)
    if method == "tools/list":
        return list_payload(registry, verified, rpc_id)
    if method == "tools/call":
        try:
            return await call_tool_payload(deps, verified, token, params, rpc_id)
        except AppError as error:
            return is_error_result(error.message, rpc_id)
        except Exception as error:
            return is_error_result(str(error), rpc_id)
    return rpc_error(-32601, "Method not found", rpc_id)


async def handle_post(
    registry: dict[str, Any],
    deps: McpToolDeps,
    content_type: str | None,
    raw: bytes,
    verified: VerifiedToken,
    token: str,
) -> Response:
    if content_type is None or "application/json" not in content_type:
        return json_rpc(415, rpc_error(-32000, "Unsupported Media Type: Content-Type must be application/json", None))
    try:
        body = codec.loads(raw)
    except ValueError:
        return json_rpc(400, rpc_error(-32700, "Parse error: Invalid JSON", None))
    if isinstance(body, list):
        if not body:
            return json_rpc(400, rpc_error(-32600, "Bad Request: empty JSON-RPC batch", None))
        calls: list[tuple[dict[str, Any], Any]] = []
        for item in body:
            if not isinstance(item, dict) or not isinstance(item.get("method"), str):
                return json_rpc(400, rpc_error(-32600, "Bad Request: JSON-RPC batch contains an invalid message", None))
            if "params" in item and not isinstance(item["params"], dict):
                return json_rpc(400, rpc_error(-32600, "Bad Request: JSON-RPC batch contains an invalid message", None))
            if "id" in item:
                item_id, valid = normalize_id(item["id"])
                if not valid:
                    return json_rpc(400, rpc_error(-32600, "Bad Request: JSON-RPC batch contains an invalid message", None))
                calls.append((item, item_id))
        if not calls:
            return Response(b"", 202)
        return sse([await dispatch(registry, deps, verified, token, item, item_id) for item, item_id in calls])
    if not isinstance(body, dict) or not isinstance(body.get("method"), str):
        return invalid_message(None)
    if "params" in body and not isinstance(body["params"], dict):
        item_id, _ = normalize_id(body.get("id"))
        return invalid_message(item_id)
    if "id" not in body:
        return Response(b"", 202)
    item_id, valid = normalize_id(body["id"])
    if not valid:
        return invalid_message(item_id)
    if body["method"].startswith("notifications/"):
        return Response(b"", 202)
    return sse([await dispatch(registry, deps, verified, token, body, item_id)])
