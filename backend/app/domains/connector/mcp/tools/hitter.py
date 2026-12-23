from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

from app.core.errors import AppError, fail
from app.domains.connector.mcp.tools import coach_schemas as schemas
from app.domains.connector.mcp.tools.coach_schemas import ObjectSchema
from app.domains.connector.mcp.tools.coach_shared import (
    call_mcp_tool,
    hours_set_body,
    list_message_threads,
    open_slots_body,
    preview_message_draft,
    send_drafted_message,
    sessions_list_body,
    time_add_body,
    time_block_body,
)
from app.domains.connector.types import McpToolCall

HITTER_HOURS_SET_DESC = (
    "REPLACES THE WHOLE WEEK: save your bookable weekly hitting hours (weekday, start/end HH:MM, court per block)"
    " plus gap 0/15/30 min. Returns hours before and after."
)


async def hitter_sessions(deps: Any, auth: Any, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.schedule_list_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: sessions_list_body(args, call_ctx),
        call=McpToolCall(tool="hitter_sessions", command="sessions.list", scopes=["read"], role="hitter"),
    )


async def hitter_availability(deps: Any, auth: Any, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.open_slots_input, raw_args)
    late = datetime(int(args["to"][0:4]), int(args["to"][5:7]), int(args["to"][8:10]), tzinfo=UTC)
    early = datetime(int(args["from"][0:4]), int(args["from"][5:7]), int(args["from"][8:10]), tzinfo=UTC)
    span = math.floor((late - early).total_seconds() / 86400 + 0.5) + 1
    if not 1 <= span <= 42:
        raise fail.bad_request("Pick a range of 1 to 42 days.", {"reason": "range_too_wide", "field": "to"})
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: open_slots_body(args, args.get("role", "hitting"), call_ctx),
        call=McpToolCall(tool="hitter_availability", command="availability.days", scopes=["read"], role="hitter"),
    )


async def hitter_hours_set(deps: Any, auth: Any, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.availability_set_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: hours_set_body(args, call_ctx),
        call=McpToolCall(tool="hitter_hours_set", command="hours.set", scopes=["write"], role="hitter"),
    )


async def hitter_time_add(deps: Any, auth: Any, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.time_add_input, raw_args)
    role = args.get("role", "hitting")
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: time_add_body(args, role, call_ctx),
        call=McpToolCall(tool="hitter_time_add", command="availability.add", scopes=["write"], role="hitter"),
    )


async def hitter_time_block(deps: Any, auth: Any, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.time_block_input, raw_args)
    role = args.get("role", "hitting")
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: time_block_body(args, role, call_ctx),
        call=McpToolCall(tool="hitter_time_block", command="availability.block", scopes=["write"], role="hitter"),
    )


async def hitter_messages(deps: Any, auth: Any, raw_args: Any) -> Any:
    schemas.parse_input(schemas.empty_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _messages_body(call_ctx),
        call=McpToolCall(tool="hitter_messages", command="messages.threads", scopes=["read"], role="hitter"),
    )


async def _messages_body(call_ctx: dict[str, Any]) -> dict[str, Any]:
    return await list_message_threads(call_ctx)


async def hitter_message_draft(deps: Any, auth: Any, raw_args: Any) -> Any:
    return await preview_message_draft(deps, {"tool": "hitter_message_draft", "role": "hitter"}, auth, raw_args)


async def hitter_message_send(deps: Any, auth: Any, raw_args: Any) -> Any:
    return await send_drafted_message(deps, {"tool": "hitter_message_send", "role": "hitter"}, auth, raw_args)


hitter_tool_roles: dict[str, list[str]] = {
    "hitter_sessions": ["hitter"],
    "hitter_availability": ["hitter"],
    "hitter_hours_set": ["hitter"],
    "hitter_time_add": ["hitter"],
    "hitter_time_block": ["hitter"],
    "hitter_messages": ["hitter"],
    "hitter_message_draft": ["hitter"],
    "hitter_message_send": ["hitter"],
}

hitter_tool_commands: dict[str, str] = {
    "hitter_sessions": "sessions.list",
    "hitter_availability": "availability.days",
    "hitter_hours_set": "hours.set",
    "hitter_time_add": "availability.add",
    "hitter_time_block": "availability.block",
    "hitter_messages": "messages.threads",
    "hitter_message_draft": "messages.read",
    "hitter_message_send": "messages.send",
}

_HITTER_RUNNERS: dict[str, Any] = {
    "hitter_sessions": hitter_sessions,
    "hitter_availability": hitter_availability,
    "hitter_hours_set": hitter_hours_set,
    "hitter_time_add": hitter_time_add,
    "hitter_time_block": hitter_time_block,
    "hitter_messages": hitter_messages,
    "hitter_message_draft": hitter_message_draft,
    "hitter_message_send": hitter_message_send,
}

HITTER_SCHEMAS: dict[str, ObjectSchema] = {
    "hitter_sessions": schemas.schedule_list_input,
    "hitter_availability": schemas.open_slots_input,
    "hitter_hours_set": schemas.availability_set_input,
    "hitter_time_add": schemas.time_add_input,
    "hitter_time_block": schemas.time_block_input,
    "hitter_messages": schemas.empty_input,
    "hitter_message_draft": schemas.draft_input,
    "hitter_message_send": schemas.send_input,
}

_HITTER_DESCRIPTIONS: dict[str, str] = {
    "hitter_sessions": "Your upcoming hitting sessions with seats taken, waitlist and price.",
    "hitter_availability": "Your hitting availability, day by day (YYYY-MM-DD, your time zone, up to 42 days).",
    "hitter_hours_set": HITTER_HOURS_SET_DESC,
    "hitter_time_add": 'Make one extra hitting time available (once or weekly, UTC instants). Same as the Day/Week "Make available" menu.',
    "hitter_time_block": 'Block off hitting time as Busy (once or weekly, UTC instants) with a private note. Same as the Day/Week "Block this time" menu.',
    "hitter_messages": "Your conversations, newest first: one per family plus groups.",
    "hitter_message_draft": "Preview a message before sending: validates you can post here and shows exactly what recipients see. Does not send.",
    "hitter_message_send": "Send a message in a conversation you belong to. Requires a draft preview first (draftId).",
}


async def run_hitter_tool(deps: Any, tool: str, raw_args: Any, auth: Any) -> Any:
    runner = _HITTER_RUNNERS.get(tool)
    if runner is None:
        raise AppError("not_found", "Unknown tool.", {"reason": "unknown_tool"})
    return await runner(deps, auth, raw_args)


def register_hitter_tools(server: dict[str, Any]) -> None:
    for name in _HITTER_RUNNERS:
        server[name] = {"description": _HITTER_DESCRIPTIONS[name], "schema": HITTER_SCHEMAS[name], "kind": "hitter"}
