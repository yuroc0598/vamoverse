from typing import Any

from app.core import json as codec
from app.core.errors import AppError
from app.domains.connector.mcp.tools import coach_schemas as schemas
from app.domains.connector.mcp.tools.catalog import TOOL_KINDS, VALIDATION_SCHEMAS
from app.domains.connector.mcp.tools.coach import run_coach_tool
from app.domains.connector.mcp.tools.hitter import run_hitter_tool
from app.domains.connector.mcp.tools.parent import parent_handlers
from app.domains.connector.mcp.tools.player import player_handlers
from app.domains.connector.types import McpToolAuth, McpToolDeps, ToolOutcome, VerifiedToken


def validation_schema(name: str) -> Any:
    return VALIDATION_SCHEMAS.get(name)


def validation_message(name: str, args: Any) -> str | None:
    schema = validation_schema(name)
    if schema is None:
        return None
    _, issues = schema.run(args)
    if not issues:
        return None
    return f"Input validation error: Invalid arguments for tool {name}: {', '.join(schemas.format_issue(path, message) for path, message in issues)}"


async def run_tool(deps: McpToolDeps, verified: VerifiedToken, token: str, name: str, args: Any) -> ToolOutcome:
    if name == "ping":
        return {"ok": "pong"}
    auth: McpToolAuth = {"token": token, "userId": verified["userId"]}
    kind = TOOL_KINDS.get(name)
    if kind == "coach":
        message = validation_message(name, args)
        if message is not None:
            return {"isError": message}
        return {"ok": codec.text(await run_coach_tool(deps, name, args, auth))}
    if kind == "hitter":
        message = validation_message(name, args)
        if message is not None:
            return {"isError": message}
        return {"ok": codec.text(await run_hitter_tool(deps, name, args, auth))}
    if kind in ("player", "parent"):
        handlers = player_handlers if kind == "player" else parent_handlers
        message = validation_message(name, args)
        if message is not None:
            return {"isError": message}
        schema = validation_schema(name)
        if schema is None:
            return {"rpcError": (-32602, f"Tool {name} not found")}
        data, _ = schema.run(args)
        try:
            result = await handlers[name](verified, data, deps)
        except AppError as error:
            return {"playerError": error}
        return {"ok": codec.text(result)}
    return {"rpcError": (-32602, f"Tool {name} not found")}
