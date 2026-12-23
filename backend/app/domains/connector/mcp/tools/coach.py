from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.errors import AppError
from app.domains.connector.mcp.tools import coach_schemas as schemas
from app.domains.connector.mcp.tools.coach_runners import (
    coach_availability_set,
    coach_lesson_create,
    coach_lesson_reschedule,
    coach_message_draft,
    coach_message_send,
    coach_messages_list,
    coach_open_slots,
    coach_schedule_list,
    coach_students_list,
    coach_time_add,
    coach_time_block,
)
from app.domains.connector.mcp.tools.coach_schemas import ObjectSchema

if TYPE_CHECKING:
    from app.domains.connector.types import McpToolAuth, McpToolDeps

draft_input: ObjectSchema = schemas.draft_input

send_input: ObjectSchema = schemas.send_input

schedule_list_input: ObjectSchema = schemas.schedule_list_input

open_slots_input: ObjectSchema = schemas.open_slots_input

empty_input: ObjectSchema = schemas.empty_input

hours_block_input: ObjectSchema = schemas.hours_block_input

availability_set_input: ObjectSchema = schemas.availability_set_input

time_add_input: ObjectSchema = schemas.time_add_input

time_block_input: ObjectSchema = schemas.time_block_input

lesson_create_input: ObjectSchema = schemas.lesson_create_input

lesson_reschedule_input: ObjectSchema = schemas.lesson_reschedule_input

COACH_AVAILABILITY_SET_DESC = (
    "REPLACES THE WHOLE WEEK: save your bookable weekly hours (weekday, start/end HH:MM, court per block) plus gap 0/15/30 min. Returns hours before and after."
)


coach_tool_roles: dict[str, list[str]] = {
    "coach_schedule_list": ["coach"],
    "coach_students_list": ["coach"],
    "coach_open_slots": ["coach"],
    "coach_messages_list": ["coach"],
    "coach_message_draft": ["coach"],
    "coach_message_send": ["coach"],
    "coach_availability_set": ["coach"],
    "coach_lesson_create": ["coach"],
    "coach_lesson_reschedule": ["coach"],
    "coach_time_add": ["coach"],
    "coach_time_block": ["coach"],
}

coach_tool_commands: dict[str, str] = {
    "coach_schedule_list": "sessions.list",
    "coach_students_list": "clients.list",
    "coach_open_slots": "availability.days",
    "coach_messages_list": "messages.threads",
    "coach_message_draft": "messages.read",
    "coach_message_send": "messages.send",
    "coach_availability_set": "hours.set",
    "coach_lesson_create": "offerings.create",
    "coach_lesson_reschedule": "sessions.move",
    "coach_time_add": "availability.add",
    "coach_time_block": "availability.block",
}

_COACH_RUNNERS: dict[str, Any] = {
    "coach_schedule_list": coach_schedule_list,
    "coach_students_list": coach_students_list,
    "coach_open_slots": coach_open_slots,
    "coach_messages_list": coach_messages_list,
    "coach_message_draft": coach_message_draft,
    "coach_message_send": coach_message_send,
    "coach_availability_set": coach_availability_set,
    "coach_lesson_create": coach_lesson_create,
    "coach_lesson_reschedule": coach_lesson_reschedule,
    "coach_time_add": coach_time_add,
    "coach_time_block": coach_time_block,
}

COACH_SCHEMAS: dict[str, ObjectSchema] = {
    "coach_schedule_list": schemas.schedule_list_input,
    "coach_students_list": schemas.students_list_input,
    "coach_open_slots": schemas.open_slots_input,
    "coach_messages_list": schemas.empty_input,
    "coach_message_draft": schemas.draft_input,
    "coach_message_send": schemas.send_input,
    "coach_availability_set": schemas.availability_set_input,
    "coach_lesson_create": schemas.lesson_create_input,
    "coach_lesson_reschedule": schemas.lesson_reschedule_input,
    "coach_time_add": schemas.time_add_input,
    "coach_time_block": schemas.time_block_input,
}

_COACH_DESCRIPTIONS: dict[str, str] = {
    "coach_schedule_list": "Your upcoming lessons and hitting sessions (default next 14 days) with seats taken, waitlist and price.",
    "coach_students_list": "Your client list: contact, @username, upcoming bookings, last session and anything owed. Search or filter to booked.",
    "coach_open_slots": "Your availability day by day (YYYY-MM-DD, your time zone, up to 42 days): weekly hours plus one-off adds and blocks.",
    "coach_messages_list": "Your conversations, newest first: one per family plus groups. Includes mute state, subtitles and announcement flags.",
    "coach_message_draft": "Preview a message before sending: validates you can post here and shows exactly what recipients see. Does not send.",
    "coach_message_send": "Send a message in a conversation you belong to. Requires a draft preview first (draftId).",
    "coach_availability_set": COACH_AVAILABILITY_SET_DESC,
    "coach_lesson_create": (
        "Create a group or private lesson or paid hitting, one-time or weekly (weekdays). Returns the offering, sessions created and overlaps."
    ),
    "coach_lesson_reschedule": "Move one lesson to a new date, time or length. Booked players are told and can cancel free until it starts.",
    "coach_time_add": 'Make one extra time available (once or weekly, UTC instants). Same as the Day/Week "Make available" menu.',
    "coach_time_block": 'Block off time as Busy (once or weekly, UTC instants) with a private note. Same as the Day/Week "Block this time" menu.',
}


async def run_coach_tool(deps: McpToolDeps, tool: str, raw_args: Any, auth: McpToolAuth | None) -> Any:
    runner = _COACH_RUNNERS.get(tool)
    if runner is None:
        raise AppError("not_found", "Unknown tool.", {"reason": "unknown_tool"})
    return await runner(deps, auth, raw_args)


def register_coach_tools(server: dict[str, Any]) -> None:
    for name in _COACH_RUNNERS:
        server[name] = {"description": _COACH_DESCRIPTIONS[name], "schema": COACH_SCHEMAS[name], "kind": "coach"}
