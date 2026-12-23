from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from app.core.errors import fail
from app.core.input_errors import body_from
from app.domains.connector.mcp.tools import coach_schemas as schemas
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
from app.domains.schedule.schemas import MoveSession, NewOffering
from app.domains.schedule.service import offering_create, session_edit
from app.domains.students.service import client_list
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.connector.types import McpToolAuth, McpToolDeps


async def coach_schedule_list(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.schedule_list_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: sessions_list_body(args, call_ctx),
        call=McpToolCall(tool="coach_schedule_list", command="sessions.list", scopes=["read"], role="coach"),
    )


async def coach_students_list(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.students_list_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _students_body(args, call_ctx),
        call=McpToolCall(tool="coach_students_list", command="clients.list", scopes=["read"], role="coach"),
    )


async def _students_body(args: dict[str, Any], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    clients = await client_list.list_clients(
        call_ctx["db"], provider_id, search=args.get("search"), include_archived=args.get("includeArchived", False), booked=args.get("booked", False)
    )
    return {"clients": clients}


async def coach_open_slots(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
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
        lambda call_ctx: open_slots_body(args, args.get("role", "private"), call_ctx),
        call=McpToolCall(tool="coach_open_slots", command="availability.days", scopes=["read"], role="coach"),
    )


async def coach_messages_list(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    schemas.parse_input(schemas.empty_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _messages_list_body(call_ctx),
        call=McpToolCall(tool="coach_messages_list", command="messages.threads", scopes=["read"], role="coach"),
    )


async def _messages_list_body(call_ctx: dict[str, Any]) -> dict[str, Any]:
    return await list_message_threads(call_ctx)


async def coach_message_draft(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    return await preview_message_draft(deps, {"tool": "coach_message_draft", "role": "coach"}, auth, raw_args)


async def coach_message_send(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    return await send_drafted_message(deps, {"tool": "coach_message_send", "role": "coach"}, auth, raw_args)


async def coach_availability_set(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.availability_set_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: hours_set_body(args, call_ctx),
        call=McpToolCall(tool="coach_availability_set", command="hours.set", scopes=["write"], role="coach"),
    )


async def coach_lesson_create(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.lesson_create_input, raw_args)
    if args["kind"] == "group" and args.get("capacity") is None:
        raise fail.bad_request("Choose a capacity for a group lesson.", {"reason": "invalid_input", "field": "capacity"})
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _lesson_create_body(args, call_ctx),
        call=McpToolCall(tool="coach_lesson_create", command="offerings.create", scopes=["write"], role="coach"),
    )


async def _lesson_create_body(args: dict[str, Any], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    payload: dict[str, Any] = {
        "kind": args["kind"],
        "title": args.get("title", "Hitting session" if args["kind"] == "hitting" else "Lesson"),
        "priceCents": args.get("priceCents", 0),
        "capacity": args.get("capacity", 1),
        "methods": [],
        "visibility": "public",
        "audience": "adults",
        "startDate": args["startDate"],
        "startTime": args["startTime"],
        "durationMinutes": args["durationMinutes"],
    }
    if args.get("weekdays") is not None:
        payload["repeatWeekdays"] = args["weekdays"]
    if args.get("courtId") is not None:
        payload["courtId"] = args["courtId"]
    created = await offering_create.create_offering_flow(call_ctx["db"], provider_id, call_ctx["actor"]["userId"], body_from(NewOffering, payload))
    return {"offeringId": created["offering"]["id"], "sessionsCreated": created["sessionsCreated"], "overlaps": created["eventOverlaps"]}


async def coach_lesson_reschedule(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.lesson_reschedule_input, raw_args)
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _lesson_reschedule_body(args, call_ctx),
        call=McpToolCall(tool="coach_lesson_reschedule", command="sessions.move", scopes=["write"], role="coach"),
    )


async def _lesson_reschedule_body(args: dict[str, Any], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    payload: dict[str, Any] = {"sessionId": args["sessionId"]}
    if args.get("date") is not None:
        payload["date"] = args["date"]
    if args.get("startTime") is not None:
        payload["startTime"] = args["startTime"]
    if args.get("durationMinutes") is not None:
        payload["durationMinutes"] = args["durationMinutes"]
    changes = {key: payload[key] for key in payload if key != "sessionId"}
    moved = await session_edit.update_session_flow(provider_id, args["sessionId"], body_from(MoveSession, changes), allow_move=True)
    return {"sessionId": moved["session"]["id"], "moved": moved["moved"], "notifiedCount": moved["notified"]}


async def coach_time_add(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.time_add_input, raw_args)
    role = args.get("role", "private")
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: time_add_body(args, role, call_ctx),
        call=McpToolCall(tool="coach_time_add", command="availability.add", scopes=["write"], role="coach"),
    )


async def coach_time_block(deps: McpToolDeps, auth: McpToolAuth | None, raw_args: Any) -> Any:
    args = schemas.parse_input(schemas.time_block_input, raw_args)
    role = args.get("role", "private")
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: time_block_body(args, role, call_ctx),
        call=McpToolCall(tool="coach_time_block", command="availability.block", scopes=["write"], role="coach"),
    )
