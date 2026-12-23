from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.accounts.service.accounts import load_actor
from app.domains.availability.service.open import open_availability
from app.domains.bookings.schemas import Cancellation, NewBooking, OpenTimeBooking
from app.domains.bookings.service import book_time, booking, cancel_request, queries
from app.domains.bookings.service.sweep import release_expired_holds
from app.domains.chat.schemas import SendMessage, StartThread
from app.domains.chat.service import inbox, sending, starting
from app.domains.chat.service.threads import require_member
from app.domains.connector.mcp import audit
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.drafts import sign_draft, verify_draft
from app.domains.connector.mcp.repo import auth as repo
from app.domains.connector.mcp.repo import oauth as oauth_repo
from app.domains.connector.mcp.tools import player_schemas as schemas
from app.domains.payments.service.to_pay import family_to_pay
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.connector.types import AuditStatus, GateOpts, McpRole, VerifiedToken


def sent_via_for(verified: VerifiedToken) -> str:
    return f"mcp:{verified.get('clientName') or verified.get('clientId') or 'unknown'}"


def _reason_of(error: Any) -> str:
    if isinstance(error, AppError):
        details = error.details
        if details is not None and details.get("reason") is not None:
            return str(details["reason"])
        return error.code
    return "internal_error"


def _tool_call(opts: GateOpts) -> Any:
    call: dict[str, Any] = {"tool": opts["tool"], "scopes": [opts["scope"]]}
    if opts.get("command") is not None:
        call["command"] = opts["command"]
    if opts.get("input") is not None:
        call["input"] = opts["input"]
    return call


async def gate_and_list_bookings(ctx: dict[str, Any], actor: Actor, scope: Literal["upcoming", "past"]) -> Any:
    gates.need_user(actor)
    return await queries.list_my_bookings(ctx["db"], actor["userId"], scope)


async def gate_and_list_threads(ctx: dict[str, Any], actor: Actor) -> Any:
    gates.need_user(actor)
    return await inbox.list_threads(ctx["db"], actor, clock.fixture_business_now())


async def gate_and_family_balance(ctx: dict[str, Any], actor: Actor) -> Any:
    gates.need_user(actor)
    await release_expired_holds(ctx["db"])
    return await family_to_pay(ctx["db"], actor["userId"])


async def gate_and_start_thread(ctx: dict[str, Any], actor: Actor, provider_id: str) -> Any:
    gates.need_user(actor)
    return await starting.start_thread(ctx["db"], actor, StartThread(provider_id=provider_id))


async def gate_mcp_tool(dbh: Db, verified: VerifiedToken, opts: GateOpts) -> Actor:
    await mcp_auth.authorize_mcp_tool(dbh, verified, _tool_call(opts))
    if not any(role in verified["roles"] for role in opts["roles"]):
        await audit.log_tool_call(dbh, verified, "denied", "wrong_role", tool=opts["tool"], command=opts.get("command"), input=opts.get("input"))
        raise fail.forbidden("This assistant is not set up for that role.", {"reason": "wrong_role"})
    actor = await load_actor(dbh, verified["userId"])
    if actor is None or actor["userId"] != verified["userId"]:
        await audit.log_tool_call(dbh, verified, "denied", "unknown_actor", tool=opts["tool"], command=opts.get("command"), input=opts.get("input"))
        raise fail.unauthorized("Please sign in.", {"reason": "unknown_actor"})
    return actor


async def exec_mcp_call(dbh: Db, verified: VerifiedToken, fn: Callable[..., Any], *, tool: str, command: str | None = None, input: Any = None) -> Any:
    try:
        result = await fn()
        await audit.log_tool_call(dbh, verified, "ok", None, tool=tool, command=command, input=input)
        return result
    except Exception as error:
        status: AuditStatus = "denied" if isinstance(error, AppError) else "error"
        await audit.log_tool_call(dbh, verified, status, _reason_of(error), tool=tool, command=command, input=input)
        raise


async def create_message_draft(dbh: Db, verified: VerifiedToken, secret: str, tool: str, roles: list[McpRole], tool_input: dict[str, Any]) -> dict[str, Any]:
    actor = await gate_mcp_tool(dbh, verified, {"tool": tool, "scope": "read", "roles": roles, "input": tool_input})

    async def run() -> dict[str, Any]:
        await require_member(dbh, actor, tool_input["threadId"])
        return {
            "draftToken": sign_draft(secret, {"threadId": tool_input["threadId"], "userId": verified["userId"], "body": tool_input["body"]}),
            "threadId": tool_input["threadId"],
            "preview": tool_input["body"],
        }

    return await exec_mcp_call(dbh, verified, run, tool=tool, input=tool_input)


async def send_drafted_message(dbh: Db, verified: VerifiedToken, secret: str, tool: str, roles: list[McpRole], tool_input: dict[str, Any]) -> dict[str, Any]:
    redacted = dict(tool_input)
    redacted["draftToken"] = "[redacted]"
    actor = await gate_mcp_tool(dbh, verified, {"tool": tool, "command": "messages.send", "scope": "write", "roles": roles, "input": redacted})
    if not tool_input.get("draftToken"):
        await audit.log_tool_call(dbh, verified, "denied", "draft_required", tool=tool, command="messages.send")
        raise fail.conflict("Preview the message first, then send with that preview.", {"reason": "draft_required"})
    verdict = verify_draft(secret, tool_input["draftToken"], {"threadId": tool_input["threadId"], "userId": verified["userId"], "body": tool_input["body"]})
    if not verdict.get("ok"):
        reason = "draft_expired" if verdict.get("reason") == "expired" else "draft_required"
        await audit.log_tool_call(dbh, verified, "denied", reason, tool=tool, command="messages.send")
        raise fail.conflict(
            "That preview expired. Preview the message again, then send."
            if verdict.get("reason") == "expired"
            else "That preview does not match this message. Preview again, then send.",
            {"reason": reason},
        )

    async def run() -> dict[str, Any]:
        gates.need_user(actor)
        fields: dict[str, Any] = {"body": tool_input["body"]}
        if tool_input.get("mentions") is not None:
            fields["mentions"] = tool_input["mentions"]
        if tool_input.get("mentionSpans") is not None:
            fields["mention_spans"] = tool_input["mentionSpans"]
        msg = await sending.send_from(dbh, actor, tool_input["threadId"], SendMessage(**fields))
        await dbh.query(oauth_repo.MESSAGE_SENT_VIA, [sent_via_for(verified), msg["id"]])
        return {"messageId": msg["id"], "createdAt": msg["createdAt"]}

    return await exec_mcp_call(dbh, verified, run, tool=tool, command="messages.send")


PLAYER_TOOL_COMMANDS: dict[str, str] = {
    "player_lessons": "bookings.mine",
    "player_open_slots": "availability.open",
    "player_book_slot": "bookings.bookTime",
    "player_book_session": "bookings.create",
    "player_coach_threads": "messages.threads",
    "player_message_start": "messages.start",
    "player_message_draft": "",
    "player_message_send": "messages.send",
    "player_balance": "payments.toPay",
    "player_cancel_booking": "bookings.cancel",
}


async def _player_lessons(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_lessons", "command": "bookings.mine", "scope": "read", "roles": ["player"], "input": tool_input}
    )

    async def run_player_lessons() -> Any:
        return await gate_and_list_bookings(ctx, actor, tool_input["scope"])

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_player_lessons,
        tool="player_lessons",
        command="bookings.mine",
        input=tool_input,
    )


async def _player_open_slots(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_open_slots", "command": "availability.open", "scope": "read", "roles": ["player"], "input": tool_input}
    )

    async def run() -> Any:
        slot = tool_input
        return await open_availability(ctx["db"], actor, slot["slug"], slot.get("role"), slot.get("from"), slot.get("days", 42), None, clock.business_now())

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="player_open_slots",
        command="availability.open",
        input=tool_input,
    )


async def _player_book_slot(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_book_slot", "command": "bookings.bookTime", "scope": "write", "roles": ["player"], "input": tool_input}
    )

    async def run() -> Any:
        gates.need_user(actor)
        return await book_time.book_open_time(
            ctx["db"],
            actor,
            OpenTimeBooking(slot_token=tool_input["slotToken"], player_id=None, use_credit=tool_input.get("useCredit", False), method=tool_input.get("method")),
        )

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="player_book_slot",
        command="bookings.bookTime",
        input=tool_input,
    )


async def _player_book_session(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_book_session", "command": "bookings.create", "scope": "write", "roles": ["player"], "input": tool_input}
    )

    async def run() -> Any:
        gates.need_user(actor)
        wish = NewBooking(
            session_id=tool_input["sessionId"],
            waitlist_player_ids=[],
            request_player_ids=[],
            use_credit=tool_input.get("useCredit", False),
            method=tool_input.get("method"),
        )
        return await booking.book(ctx["db"], actor, wish, tool_input.get("requestId") or new_id("ord"))

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="player_book_session",
        command="bookings.create",
        input=tool_input,
    )


async def _player_coach_threads(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_coach_threads", "command": "messages.threads", "scope": "read", "roles": ["player"], "input": tool_input}
    )

    async def run_player_threads() -> Any:
        return await gate_and_list_threads(ctx, actor)

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_player_threads,
        tool="player_coach_threads",
        command="messages.threads",
        input=tool_input,
    )


async def _player_message_start(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_message_start", "command": "messages.start", "scope": "write", "roles": ["player"], "input": tool_input}
    )

    async def run_player_start() -> Any:
        return await gate_and_start_thread(ctx, actor, tool_input["providerId"])

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run_player_start,
        tool="player_message_start",
        command="messages.start",
        input=tool_input,
    )


async def _player_message_draft(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    return await create_message_draft(ctx["db"], verified, ctx["draftSecret"], "player_message_draft", ["player"], tool_input)


async def _player_message_send(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    return await send_drafted_message(ctx["db"], verified, ctx["draftSecret"], "player_message_send", ["player"], tool_input)


async def _player_balance(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_balance", "command": "payments.toPay", "scope": "read", "roles": ["player"], "input": tool_input}
    )

    async def run() -> Any:
        return await gate_and_family_balance(ctx, actor)

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="player_balance",
        command="payments.toPay",
        input=tool_input,
    )


async def _player_cancel_booking(verified: VerifiedToken, tool_input: dict[str, Any], ctx: dict[str, Any]) -> Any:
    actor = await gate_mcp_tool(
        ctx["db"], verified, {"tool": "player_cancel_booking", "command": "bookings.cancel", "scope": "write", "roles": ["player"], "input": tool_input}
    )
    row = await maybe_one(ctx["db"], repo.BOOKING_OWNER, [tool_input["bookingId"]])
    if row is not None and row["bookedBy"] != actor["userId"] and row["playerId"] != actor["playerId"]:
        await audit.log_tool_call(ctx["db"], verified, "denied", "not_your_booking", tool="player_cancel_booking", command="bookings.cancel", input=tool_input)
        raise fail.forbidden("You can only cancel your own bookings.", {"reason": "not_your_booking"})

    async def run() -> Any:
        gates.need_user(actor)
        return await cancel_request.cancel(ctx["db"], actor, tool_input["bookingId"], Cancellation(all_in_series=False, waive_fee=False), None)

    return await exec_mcp_call(
        ctx["db"],
        verified,
        run,
        tool="player_cancel_booking",
        command="bookings.cancel",
        input=tool_input,
    )


player_handlers: dict[str, Any] = {
    "player_lessons": _player_lessons,
    "player_open_slots": _player_open_slots,
    "player_book_slot": _player_book_slot,
    "player_book_session": _player_book_session,
    "player_coach_threads": _player_coach_threads,
    "player_message_start": _player_message_start,
    "player_message_draft": _player_message_draft,
    "player_message_send": _player_message_send,
    "player_balance": _player_balance,
    "player_cancel_booking": _player_cancel_booking,
}

player_tool_defs: list[dict[str, Any]] = [
    {"name": "player_lessons", "description": "Your upcoming or past bookings with session, payment state, and cancel cost.", "schema": schemas.lessons_input},
    {
        "name": "player_open_slots",
        "description": "A coach or hitter's open bookable times (hourly starts, up to 42 days). Each slot has a slotToken for booking.",
        "schema": schemas.open_slots_input,
    },
    {
        "name": "player_book_slot",
        "description": "Book one open time with its slotToken. Creates the lesson and your booking together. 409 if just taken.",
        "schema": schemas.book_slot_input,
    },
    {
        "name": "player_book_session",
        "description": "Book a listed group session by id, for yourself. A card payment may return a checkout link (returned, never followed).",
        "schema": schemas.book_session_input,
    },
    {"name": "player_coach_threads", "description": "Your conversations with coaches, newest first.", "schema": schemas.empty_input},
    {
        "name": "player_message_start",
        "description": "Open (or find) a 1:1 with a coach you train with. Needs a booking connection; sends nothing.",
        "schema": schemas.message_start_input,
    },
    {
        "name": "player_message_draft",
        "description": "Preview a message before sending: validates you can post here. Does not send. Returns a draft token the send requires.",
        "schema": schemas.message_draft_input,
    },
    {
        "name": "player_message_send",
        "description": "Send a message to your coach. Requires the draft token from a preview of the exact same body.",
        "schema": schemas.message_send_input,
    },
    {
        "name": "player_balance",
        "description": "What you have to pay (lessons once started). Read-only totals and how-to-pay lines; never pays.",
        "schema": schemas.empty_input,
    },
    {
        "name": "player_cancel_booking",
        "description": "Cancel one of your own bookings. Refunds and credits follow the coach policy; returns the cost outcome.",
        "schema": schemas.cancel_booking_input,
    },
]


def player_tool_error(error: Any) -> dict[str, Any]:
    if isinstance(error, AppError):
        return {"content": [{"type": "text", "text": codec.text({"error": _reason_of(error), "message": error.message})}], "isError": True}
    raise error


def register_player_tools(server: dict[str, Any]) -> None:
    for definition in player_tool_defs:
        server[definition["name"]] = {"description": definition["description"], "schema": definition["schema"], "kind": "player"}
