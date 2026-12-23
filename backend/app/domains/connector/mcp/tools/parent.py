from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.accounts.service.players import age_on, effective_birth_date, list_family, require_managed_player
from app.domains.bookings.schemas import Cancellation, NewBooking, OpenTimeBooking
from app.domains.bookings.service import book_time, booking, cancel_request
from app.domains.connector.mcp.repo import auth as repo
from app.domains.connector.mcp.tools import parent_schemas as schemas
from app.domains.connector.mcp.tools.player import (
    create_message_draft,
    exec_mcp_call,
    gate_and_family_balance,
    gate_and_list_bookings,
    gate_and_list_threads,
    gate_and_start_thread,
    gate_mcp_tool,
    send_drafted_message,
)
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, FamilyPlayer
    from app.domains.connector.types import VerifiedToken

PARENT_TOOL_COMMANDS: dict[str, str] = {
    "parent_children": "family.list",
    "parent_child_lessons": "bookings.mine",
    "parent_book_for_child": "bookings.bookTime|bookings.create",
    "parent_cancel_for_child": "bookings.cancel",
    "parent_coach_threads": "messages.threads",
    "parent_message_start": "messages.start",
    "parent_message_draft": "",
    "parent_message_send": "messages.send",
    "parent_balance": "payments.toPay",
}


async def _managed_child(dbh: Db, actor: Actor, player_id: str) -> Any:
    try:
        return await require_managed_player(dbh, actor, player_id)
    except AppError as error:
        if error.code == "forbidden":
            raise fail.forbidden("You can only act for children you manage.", {"reason": "not_your_child"}) from error
        raise


def _age_band(age: int) -> str:
    if age < 8:
        return "under-8"
    if age <= 9:
        return "8-9"
    if age <= 11:
        return "10-11"
    if age <= 13:
        return "12-13"
    if age <= 15:
        return "14-15"
    if age <= 17:
        return "16-17"
    return "adult"


async def _parent_children(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_children", "command": "family.list", "scope": "read", "roles": ["parent"], "input": tool_input}
    )

    async def run() -> dict[str, Any]:
        gates.need_user(actor)
        rows = await list_family(ctx["db"], actor)
        today = clock.now().date().isoformat()

        def shape(row: FamilyPlayer) -> dict[str, Any]:
            born = effective_birth_date(row)
            band = _age_band(age_on(born, today)) if born else ("unknown" if row.get("guardianUserId") is not None else "adult")
            return {
                "playerId": row["id"],
                "displayName": row["displayName"],
                "junior": row.get("guardianUserId") is not None,
                "ageBand": band,
                "tier": row.get("tier"),
                "upcomingCount": row.get("upcomingCount"),
                "settling": row.get("settling"),
            }

        return {"children": [shape(row) for row in rows]}

    return await exec_mcp_call(ctx["db"], verified, run, tool="parent_children", command="family.list", input=tool_input)


async def _parent_child_lessons(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_child_lessons", "command": "bookings.mine", "scope": "read", "roles": ["parent"], "input": tool_input}
    )

    async def run_parent_lessons() -> Any:
        return await gate_and_list_bookings(ctx, actor, tool_input["scope"])

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_parent_lessons,
        tool="parent_child_lessons",
        command="bookings.mine",
        input=tool_input,
    )


async def _parent_book_for_child(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    command = "bookings.bookTime" if tool_input.get("slotToken") else "bookings.create"
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_book_for_child", "command": command, "scope": "write", "roles": ["parent"], "input": tool_input}
    )

    async def run() -> Any:
        gates.need_user(actor)
        await _managed_child(ctx["db"], actor, tool_input["playerId"])
        if tool_input.get("slotToken"):
            return await book_time.book_open_time(
                ctx["db"],
                actor,
                OpenTimeBooking(
                    slot_token=tool_input["slotToken"],
                    player_id=tool_input["playerId"],
                    use_credit=tool_input.get("useCredit", False),
                    method=tool_input.get("method"),
                ),
            )
        wish = NewBooking(
            session_id=tool_input["sessionId"],
            player_ids=[tool_input["playerId"]],
            waitlist_player_ids=[],
            request_player_ids=[],
            use_credit=tool_input.get("useCredit", False),
            method=tool_input.get("method"),
        )
        return await booking.book(ctx["db"], actor, wish, tool_input.get("requestId") or new_id("ord"))

    return await exec_mcp_call(ctx["db"], verified, run, tool="parent_book_for_child", command=command, input=tool_input)


async def _parent_cancel_for_child(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_cancel_for_child", "command": "bookings.cancel", "scope": "write", "roles": ["parent"], "input": tool_input}
    )

    async def run() -> Any:
        gates.need_user(actor)
        row = await maybe_one(ctx["db"], repo.PARENT_BOOKING_PLAYER, [tool_input["bookingId"]])
        if row is not None:
            await _managed_child(ctx["db"], actor, row["playerId"])
        return await cancel_request.cancel(ctx["db"], actor, tool_input["bookingId"], Cancellation(all_in_series=False, waive_fee=False), None)

    return await exec_mcp_call(ctx["db"], verified, run, tool="parent_cancel_for_child", command="bookings.cancel", input=tool_input)


async def _parent_coach_threads(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_coach_threads", "command": "messages.threads", "scope": "read", "roles": ["parent"], "input": tool_input}
    )

    async def run_parent_threads() -> Any:
        return await gate_and_list_threads(ctx, actor)

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_parent_threads,
        tool="parent_coach_threads",
        command="messages.threads",
        input=tool_input,
    )


async def _parent_message_start(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_message_start", "command": "messages.start", "scope": "write", "roles": ["parent"], "input": tool_input}
    )

    async def run_parent_start() -> Any:
        return await gate_and_start_thread(ctx, actor, tool_input["providerId"])

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_parent_start,
        tool="parent_message_start",
        command="messages.start",
        input=tool_input,
    )


async def _parent_message_draft(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    return await create_message_draft(ctx["db"], verified, ctx["draftSecret"], "parent_message_draft", ["parent"], tool_input)


async def _parent_message_send(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    return await send_drafted_message(ctx["db"], verified, ctx["draftSecret"], "parent_message_send", ["parent"], tool_input)


async def _parent_balance(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "parent_balance", "command": "payments.toPay", "scope": "read", "roles": ["parent"], "input": tool_input}
    )

    async def run() -> Any:
        return await gate_and_family_balance(ctx, actor)

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="parent_balance",
        command="payments.toPay",
        input=tool_input,
    )


parent_handlers: dict[str, Any] = {
    "parent_children": _parent_children,
    "parent_child_lessons": _parent_child_lessons,
    "parent_book_for_child": _parent_book_for_child,
    "parent_cancel_for_child": _parent_cancel_for_child,
    "parent_coach_threads": _parent_coach_threads,
    "parent_message_start": _parent_message_start,
    "parent_message_draft": _parent_message_draft,
    "parent_message_send": _parent_message_send,
    "parent_balance": _parent_balance,
}

parent_tool_defs: list[dict[str, Any]] = [
    {"name": "parent_children", "description": "Your player profile and the juniors you manage (name, age band, level).", "schema": schemas.empty_input},
    {"name": "parent_child_lessons", "description": "Upcoming or past lessons for you and your children.", "schema": schemas.lessons_input},
    {
        "name": "parent_book_for_child",
        "description": "Book an open time (slotToken) or a listed session (sessionId) for one of your juniors. Exactly one of the two.",
        "schema": schemas.book_for_child_input,
    },
    {
        "name": "parent_cancel_for_child",
        "description": "Cancel your child's booking. Refunds and credits follow the coach policy.",
        "schema": schemas.cancel_for_child_input,
    },
    {"name": "parent_coach_threads", "description": "Conversations with your children's coaches, newest first.", "schema": schemas.empty_input},
    {
        "name": "parent_message_start",
        "description": "Open (or find) a 1:1 with a coach your family trains with. Sends nothing.",
        "schema": schemas.message_start_input,
    },
    {
        "name": "parent_message_draft",
        "description": "Preview a message before sending: validates you can post here. Does not send. Returns a draft token the send requires.",
        "schema": schemas.message_draft_input,
    },
    {
        "name": "parent_message_send",
        "description": "Message the coach. Requires the draft token from a preview of the exact same body.",
        "schema": schemas.message_send_input,
    },
    {"name": "parent_balance", "description": "What your family has to pay. Read-only totals and how-to-pay lines; never pays.", "schema": schemas.empty_input},
]


def register_parent_tools(server: dict[str, Any]) -> None:
    for definition in parent_tool_defs:
        server[definition["name"]] = {"description": definition["description"], "schema": definition["schema"], "kind": "parent"}
