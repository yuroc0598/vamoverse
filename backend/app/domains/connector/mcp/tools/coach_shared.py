from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.input_errors import body_from
from app.core.paging import PageRequest
from app.domains.accounts.service.accounts import load_actor
from app.domains.availability.schemas import AvailabilityAdd, AvailabilityBlock
from app.domains.availability.service.derive import read_availability_snapshot
from app.domains.availability.service.write import add_availability, block_availability
from app.domains.chat.schemas import SendMessage
from app.domains.chat.service import inbox, reading, sending
from app.domains.coaches.schemas import SetHours
from app.domains.coaches.service.hours import get_hours, set_hours
from app.domains.connector.mcp import audit
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.drafts import sign_draft, verify_draft
from app.domains.connector.mcp.oauth.tokens import oauth_token_source
from app.domains.connector.mcp.repo import auth as repo
from app.domains.connector.mcp.repo import oauth as oauth_repo
from app.domains.connector.mcp.tools import coach_schemas as schemas
from app.domains.connector.types import McpToolCall
from app.domains.schedule.service.sessions import list_coach_sessions
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.connector.types import McpToolAuth, McpToolDeps, VerifiedToken


def _reason_of(error: Any) -> str:
    if isinstance(error, AppError):
        details = error.details
        if details is not None and isinstance(details.get("reason"), str):
            return details["reason"]
        return error.code if isinstance(error.code, str) else "error"
    return "error"


async def check_mcp_rate_limit(dbh: Db, user_id: str, tool: str, send: bool) -> None:
    if send:
        row = await maybe_one(dbh, repo.SEND_CAP_COUNT, [user_id])
        if row is not None and row["n"] >= 30:
            raise fail.rate_limited({"reason": "rate_limited"}, "Message limit reached for today. Try again tomorrow.")
    hour = await maybe_one(dbh, repo.WRITE_CAP_COUNT, [user_id, tool])
    if hour is not None and hour["n"] >= 60:
        raise fail.rate_limited({"reason": "rate_limited"}, "Too many requests. Try again shortly.")


async def _deny(dbh: Db, verified: VerifiedToken, tool: str, command: str | None, tool_input: Any, reason: str, error: Exception) -> None:
    await audit.log_tool_call(dbh, verified, "denied", reason, tool=tool, command=command, input=tool_input)
    raise error


async def call_mcp_tool(deps: McpToolDeps, auth: McpToolAuth | None, tool_input: Any, fn: Callable[..., Any], call: McpToolCall) -> Any:
    tool, command, scopes, role, send = call.tool, call.command, call.scopes, call.role, call.send
    dbh = deps["db"]
    draft_secret = deps["draftSecret"]
    token = auth.get("token") if auth is not None else None
    if not token:
        raise fail.unauthorized("Missing bearer token.", {"reason": "unauthorized"})
    verified = await mcp_auth.verify_token(dbh, token, oauth_token_source(dbh))
    if verified is None:
        raise fail.unauthorized("Invalid or expired token.", {"reason": "unauthorized"})
    await mcp_auth.authorize_mcp_tool(dbh, verified, {"tool": tool, "command": command, "input": tool_input, "scopes": scopes})
    actor = await load_actor(dbh, verified["userId"])
    if actor is None or actor["userId"] != verified["sub"]:
        await audit.log_tool_call(dbh, verified, "denied", "unknown_actor", tool=tool, command=command, input=tool_input)
        raise fail.unauthorized("Unknown account.", {"reason": "unknown_actor"})
    if not actor["providerId"] or role not in verified["roles"]:
        await audit.log_tool_call(dbh, verified, "denied", "wrong_role", tool=tool, command=command, input=tool_input)
        raise fail.forbidden("This assistant tool is not for your role.", {"reason": "wrong_role"})
    provider = await maybe_one(dbh, repo.PROVIDER_FLAGS_BY_ID, [actor["providerId"]])
    if provider is None or (not provider["coaching"] if role == "coach" else not provider["hitting"]):
        await audit.log_tool_call(dbh, verified, "denied", "wrong_role", tool=tool, command=command, input=tool_input)
        raise fail.forbidden("This assistant tool is not for your role.", {"reason": "wrong_role"})
    try:
        await mcp_auth.assert_adult_mcp_actor(dbh, actor)
    except Exception as error:
        await _deny(dbh, verified, tool, command, tool_input, _reason_of(error), error)
    if "write" in scopes:
        try:
            await check_mcp_rate_limit(dbh, verified["userId"], tool, send is True)
        except Exception as error:
            await _deny(dbh, verified, tool, command, tool_input, _reason_of(error), error)
    try:
        result = await fn({"db": dbh, "actor": actor, "verified": verified, "draftSecret": draft_secret})
        await audit.log_tool_call(dbh, verified, "ok", None, tool=tool, command=command, input=tool_input)
        return result
    except Exception as error:
        await audit.log_tool_call(dbh, verified, "error", _reason_of(error), tool=tool, command=command, input=tool_input)
        raise


async def list_message_threads(call_ctx: dict[str, Any]) -> dict[str, Any]:
    gates.need_user(call_ctx["actor"])
    threads = await inbox.list_threads(call_ctx["db"], call_ctx["actor"], clock.fixture_business_now())
    return {"threads": threads}


async def open_slots_body(args: dict[str, Any], role: Literal["private", "hitting"], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    read = await read_availability_snapshot(provider_id, args["from"], args["to"], role, clock.business_now())
    return {"timezone": read["timezone"], "days": read["days"]}


async def sessions_list_body(args: dict[str, Any], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    sessions = await list_coach_sessions(call_ctx["db"], provider_id, args.get("from"), args.get("to"), args.get("days", 14), args.get("offset_days", 0))
    return {
        "sessions": [
            {
                "sessionId": item["id"],
                "startsAt": item["startsAt"],
                "endsAt": item["endsAt"],
                "title": item["title"],
                "seatsTaken": item["seatsTaken"],
                "capacity": item["capacity"],
                "waitlistCount": item["waitlistCount"],
                "priceCents": item["priceCents"],
                "status": item["status"],
            }
            for item in sessions
        ]
    }


async def hours_set_body(args: dict[str, Any], call_ctx: dict[str, Any]) -> dict[str, Any]:
    provider_id = gates.need_coach(call_ctx["actor"])
    before = await get_hours(call_ctx["db"], provider_id)
    payload: dict[str, Any] = {
        "hours": [
            {"weekday": block["weekday"], "startTime": block["startTime"], "endTime": block["endTime"], "courtId": block.get("courtId")}
            for block in args["hours"]
        ]
    }
    if args.get("gapMinutes") is not None:
        payload["gapMinutes"] = args["gapMinutes"]
    after = await set_hours(call_ctx["db"], provider_id, body_from(SetHours, payload))
    return {"before": before, "after": after}


async def time_add_body(args: dict[str, Any], role: Literal["private", "hitting"], call_ctx: dict[str, Any]) -> Any:
    provider_id = gates.need_coach(call_ctx["actor"])
    read = await read_availability_snapshot(provider_id, args["date"], args["date"], role, clock.business_now())
    wish = body_from(
        AvailabilityAdd,
        {
            "date": args["date"],
            "startsAt": args["startsAt"],
            "endsAt": args["endsAt"],
            "recurrence": args["recurrence"],
            "court": {"mode": "explicit", "courtId": args["courtId"]} if args.get("courtId") else {"mode": "default"},
            "revision": read["revision"],
            "role": role,
            "range": {"from": args["date"], "to": args["date"]},
        },
    )
    return await add_availability(provider_id, wish)


async def time_block_body(args: dict[str, Any], role: Literal["private", "hitting"], call_ctx: dict[str, Any]) -> Any:
    provider_id = gates.need_coach(call_ctx["actor"])
    read = await read_availability_snapshot(provider_id, args["date"], args["date"], role, clock.business_now())
    payload: dict[str, Any] = {
        "date": args["date"],
        "startsAt": args["startsAt"],
        "endsAt": args["endsAt"],
        "recurrence": args["recurrence"],
        "revision": read["revision"],
        "role": role,
        "range": {"from": args["date"], "to": args["date"]},
    }
    if args.get("until"):
        payload["until"] = args["until"]
    if args.get("note"):
        payload["note"] = args["note"]
    return await block_availability(provider_id, body_from(AvailabilityBlock, payload))


async def preview_message_draft(deps: McpToolDeps, opts: dict[str, Any], auth: McpToolAuth | None, raw_args: Any) -> dict[str, Any]:
    args = schemas.parse_input(schemas.draft_input, raw_args)
    body = text.trim(args["body"])
    if not body:
        raise fail.bad_request("Invalid input.", {"reason": "invalid_input", "field": "body"})
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _preview_body(args, body, call_ctx),
        call=McpToolCall(tool=opts["tool"], command="messages.read", scopes=["read"], role=opts["role"]),
    )


async def _preview_body(args: dict[str, Any], body: str, call_ctx: dict[str, Any]) -> dict[str, Any]:
    actor = call_ctx["actor"]
    verified = call_ctx["verified"]
    gates.need_user(actor)
    seen = await reading.list_messages(call_ctx["db"], actor, args["threadId"], PageRequest(200, "", None), clock.fixture_business_now())
    await reading.mark_thread_read(call_ctx["db"], actor, args["threadId"])
    read = {"thread": seen["thread"], "messages": seen["messages"], "chatBoundary": None}
    return {
        "draftId": sign_draft(call_ctx["draftSecret"], {"threadId": args["threadId"], "userId": verified["userId"], "body": body}),
        "preview": {"threadId": args["threadId"], "title": read["thread"]["title"], "body": body, "mentions": args.get("mentions", [])},
        "warnings": [read["thread"]["cantSend"]] if read["thread"]["cantSend"] else [],
    }


async def send_drafted_message(deps: McpToolDeps, opts: dict[str, Any], auth: McpToolAuth | None, raw_args: Any) -> dict[str, Any]:
    args = schemas.parse_input(schemas.send_input, raw_args)
    body = text.trim(args["body"])
    if not body:
        raise fail.bad_request("Invalid input.", {"reason": "invalid_input", "field": "body"})
    return await call_mcp_tool(
        deps,
        auth,
        raw_args,
        lambda call_ctx: _send_body(args, body, call_ctx),
        call=McpToolCall(tool=opts["tool"], command="messages.send", scopes=["write"], role=opts["role"], send=True),
    )


async def _send_body(args: dict[str, Any], body: str, call_ctx: dict[str, Any]) -> dict[str, Any]:
    dbh = call_ctx["db"]
    actor = call_ctx["actor"]
    verified = call_ctx["verified"]
    verdict = verify_draft(call_ctx["draftSecret"], args["draftId"], {"threadId": args["threadId"], "userId": verified["userId"], "body": body})
    if not verdict.get("ok"):
        if verdict.get("reason") == "expired":
            raise fail.conflict("That preview expired. Preview the message again first.", {"reason": "draft_expired"})
        if verdict.get("reason") == "mismatch":
            raise fail.conflict("That preview is for a different message. Preview this exact message first.", {"reason": "draft_mismatch"})
        raise fail.conflict("Preview the message before sending.", {"reason": "draft_required"})
    gates.need_user(actor)
    fields: dict[str, Any] = {"body": body}
    if args.get("mentions") is not None:
        fields["mentions"] = args["mentions"]
    if args.get("mentionSpans") is not None:
        fields["mention_spans"] = args["mentionSpans"]
    sent = await sending.send_from(call_ctx["db"], actor, args["threadId"], SendMessage(**fields))
    sent_via = f"mcp:{verified.get('clientName') or verified.get('clientId') or 'unknown'}"
    await dbh.query(oauth_repo.MESSAGE_SENT_VIA, [sent_via, sent["id"]])
    return {"messageId": sent["id"], "createdAt": sent["createdAt"]}
