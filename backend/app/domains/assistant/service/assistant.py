from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core import json as codec
from app.core import text as core_text
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.log import logger
from app.core.ratelimit import enforce_rate_limit
from app.domains.assistant.repo import threads as repo
from app.domains.assistant.service.describe import describe_action
from app.domains.assistant.service.model import model_client
from app.domains.assistant.service.tools import build_tools
from app.shared.time import DEFAULT_TIME_ZONE
from app.shared.time_display import format_date_time

if TYPE_CHECKING:
    from app.api.inside import OwnApi
    from app.domains.accounts.types import Actor
    from app.domains.assistant.types import ActionCard, ActionOutcome, AssistantReply, PendingAction, ThreadHistory, ToolTarget

MAX_TURNS = 8
THREAD_MAX_MESSAGES = 60
THREAD_IDLE_HOURS = 12
MAX_RESULT_CHARS = 15000
ACTION_TTL_MINUTES = 30

SYSTEM = (
    "You are the assistant inside Vamoverse, an app where tennis coaches and paid hitting partners run lessons, clinics, and hitting sessions, "
    "and where players and parents book them.\n"
    "\n"
    "How to work:\n"
    "- Be brief and concrete. Plain words, no jargon, no markdown headings.\n"
    "- Use tools to look things up. Never guess ids, times, names, prices, or who is booked; find them with a list or get tool first.\n"
    "- Interpret dates and times in the user's time zone (given below). Session times you send to tools are local wall-clock dates (YYYY-MM-DD) "
    "and times (HH:MM).\n"
    "- Money amounts in tools are in cents ($40 = 4000).\n"
    '- To change anything, call the tool directly. Every change waits for the user to confirm it, so don\'t ask "should I?" first; '
    "propose it with a clear summary. You can propose several changes in one reply.\n"
    "- Never say a change is done until you see the confirmation results.\n"
    "- If something can't be done with your tools, say so briefly and point to where in the app to do it.\n"
    "- Juniors are always managed by their parent or guardian; never contact or address a junior directly."
)


def _content_of(message: Any) -> Any:
    return message["content"] if isinstance(message, dict) else message.content


def _field(value: Any, name: str) -> Any:
    return value[name] if isinstance(value, dict) else getattr(value, name)


def _context_block(actor: Actor, timezone: str) -> str:
    roles = ", ".join(
        r
        for r in (
            "coach/hitter (provider)" if actor["providerId"] else None,
            "player",
            "parent of any juniors they manage",
        )
        if r
    )
    return f"Now: {format_date_time(clock.now(), timezone, {'year': 'numeric'})} ({timezone}). User: {actor['displayName']}; can act as: {roles}."


async def _user_timezone(db: Db, actor: Actor) -> str:
    if not actor["providerId"]:
        return DEFAULT_TIME_ZONE
    row = await maybe_one(db, repo.PROVIDER_TZ_SQL, [actor["providerId"]])
    return row["tz"] if row and row["tz"] is not None else DEFAULT_TIME_ZONE


async def _active_thread(db: Db, user_id: str) -> dict[str, Any] | None:
    return await maybe_one(
        db,
        repo.ACTIVE_THREAD_SQL,
        [user_id, THREAD_IDLE_HOURS],
    )


async def _current_thread(db: Db, user_id: str) -> str:
    active = await _active_thread(db, user_id)
    return active["threadId"] if active and active["messages"] < THREAD_MAX_MESSAGES else new_id("ath")


async def _history(db: Db, user_id: str, thread_id: str) -> list[dict[str, Any]]:
    return await db.query(
        repo.HISTORY_SQL,
        [user_id, thread_id],
    )


async def _append(db: Db, user_id: str, thread_id: str, message: dict[str, Any]) -> None:
    await db.query(
        repo.APPEND_SQL,
        [new_id("asm"), user_id, thread_id, message["role"], codec.text(message["content"])],
    )


def _serialize_result(result: Any) -> str:
    shown = codec.text(result if result is not None else None)
    if core_text.length(shown) > MAX_RESULT_CHARS:
        return f"{core_text.cut(shown, 0, MAX_RESULT_CHARS)}… (truncated; ask a narrower question)"
    return shown


def _text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    parts = []
    for b in content:
        if (b["type"] if isinstance(b, dict) else b.type) == "text":
            parts.append(b["text"] if isinstance(b, dict) else b.text)
    return core_text.trim("\n".join(parts))


def _to_card(a: dict[str, Any]) -> ActionCard:
    return {"command": a["command"], "description": a["description"], "note": a["summary"]}


async def _save_proposals(t: Db, user_id: str, thread_id: str, pending_id: str | None, actions: list[dict[str, Any]]) -> str:
    if pending_id:
        await t.query(
            repo.SAVE_UPDATE_SQL,
            [pending_id, codec.text(actions)],
        )
        return pending_id
    new_id_value = new_id("act")
    await t.query(
        repo.SAVE_INSERT_SQL,
        [new_id_value, user_id, thread_id, codec.text(actions), ACTION_TTL_MINUTES],
    )
    return new_id_value


async def _drop_open_action(db: Db, user_id: str, thread_id: str) -> bool:
    rows = await db.query(
        repo.DROP_SQL,
        [user_id, thread_id],
    )
    return len(rows) > 0


async def _run_tool_uses(api: OwnApi, tool_uses: list[Any], by_name: dict[str, ToolTarget]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    results: list[dict[str, Any]] = []
    new_proposals: list[dict[str, Any]] = []
    for use in tool_uses:
        use_id = _field(use, "id")
        use_name = _field(use, "name")
        use_input = _field(use, "input")
        tool = by_name.get(use_name)
        given = dict(use_input) if use_input else {}
        summary = given.pop("summary", None)
        if tool is None:
            results.append({"type": "tool_result", "tool_use_id": use_id, "is_error": True, "content": "Unknown tool."})
        elif tool["mutates"]:
            new_proposals.append(
                {
                    "toolUseId": use_id,
                    "command": tool["command"],
                    "input": given,
                    "summary": core_text.cut(summary, 0, 200) if isinstance(summary, str) else "",
                    "description": await describe_action(api, tool["command"], given),
                }
            )
            results.append(
                {
                    "type": "tool_result",
                    "tool_use_id": use_id,
                    "content": "Not run yet: waiting for the user to confirm. Tell them in one line what will happen when they confirm.",
                }
            )
        else:
            try:
                outcome = await api.run(tool["command"], given)
                results.append({"type": "tool_result", "tool_use_id": use_id, "content": _serialize_result(outcome)})
            except Exception as error:
                message = error.message if isinstance(error, AppError) else "That lookup failed."
                if not isinstance(error, AppError):
                    logger.error("assistant.tool_failed", {"tool": tool["command"], "error": error})
                results.append({"type": "tool_result", "tool_use_id": use_id, "is_error": True, "content": message})
    return results, new_proposals


async def send_to_assistant(db: Db, actor: Actor, text: str, api: OwnApi) -> AssistantReply:
    await enforce_rate_limit(db, f"assistant:{actor['userId']}", 60, 3600)
    model = model_client()
    thread_id = await _current_thread(db, actor["userId"])
    timezone = await _user_timezone(db, actor)
    built = build_tools(actor, api)
    tools, by_name = built["tools"], built["byName"]

    abandoned = await _drop_open_action(db, actor["userId"], thread_id)
    user_message = {"role": "user", "content": f"(I didn't confirm the proposed changes.) {text}" if abandoned else text}
    messages: list[Any] = [*(await _history(db, actor["userId"], thread_id)), user_message]
    await _append(db, actor["userId"], thread_id, user_message)

    proposed: list[dict[str, Any]] = []
    pending_id: str | None = None
    reply = ""
    for _turn in range(MAX_TURNS):
        response = await model["create"](
            {
                "system": [
                    {"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}},
                    {"type": "text", "text": _context_block(actor, timezone)},
                ],
                "tools": tools,
                "messages": messages,
                "output_config": {"effort": "medium"},
                "cache_control": {"type": "ephemeral"},
            }
        )
        content = _field(response, "content")
        stop_reason = _field(response, "stop_reason")
        assistant_message = {"role": "assistant", "content": content}
        messages.append(assistant_message)
        reply = _text_of(content) or reply
        tool_uses = [b for b in content if (b["type"] if isinstance(b, dict) else b.type) == "tool_use"] if stop_reason == "tool_use" else []
        if not tool_uses:
            await _append(db, actor["userId"], thread_id, assistant_message)
            if stop_reason == "refusal":
                reply = "I can’t help with that one."
            if stop_reason == "pause_turn":
                continue
            break

        results, new_proposals = await _run_tool_uses(api, tool_uses, by_name)
        tool_message = {"role": "user", "content": results}
        messages.append(tool_message)
        saved_pending_id = pending_id
        async with tx() as t:
            await _append(t, actor["userId"], thread_id, assistant_message)
            await _append(t, actor["userId"], thread_id, tool_message)
            pending_id = await _save_proposals(t, actor["userId"], thread_id, saved_pending_id, new_proposals) if new_proposals else saved_pending_id
        proposed.extend(new_proposals)

    pending_action: PendingAction | None = {"id": pending_id, "actions": [_to_card(a) for a in proposed]} if pending_id else None
    if not reply:
        reply = "Here’s what I’ll do. Confirm to go ahead." if pending_action else "Done."
    return {"threadId": thread_id, "reply": reply, "pendingAction": pending_action}


async def resolve_action(db: Db, actor: Actor, action_id: str, decision: Literal["confirm", "cancel"], api: OwnApi) -> list[ActionOutcome]:
    claimed: list[dict[str, Any]] = []
    async with tx() as t:
        claimed = await t.query(
            repo.CLAIM_SQL,
            [action_id, actor["userId"]],
        )
    if not claimed:
        raise fail.conflict("That request expired or was already handled. Ask again.")
    thread_id, actions = claimed[0]["threadId"], claimed[0]["actions"]
    if decision == "cancel":
        await _append(db, actor["userId"], thread_id, {"role": "user", "content": "I cancelled those changes; don’t make them."})
        return [{"summary": a["description"], "ok": False, "message": "Cancelled"} for a in actions]
    outcomes: list[ActionOutcome] = []
    for position, action in enumerate(actions):
        operation = api.operation(action["command"])
        if operation is None:
            outcomes.append({"summary": action["description"], "ok": False, "message": "That request expired or was already handled. Ask again."})
            continue
        try:
            result = await api.run(action["command"], action["input"], key=f"{action_id}:{position}")
            message = None
            if isinstance(result, dict):
                message = result.get("message") if result.get("message") is not None else result.get("summary")
            outcomes.append({"summary": action["description"], "ok": True, "message": message if message is not None else "Done"})
        except Exception as error:
            outcomes.append(
                {
                    "summary": action["description"],
                    "ok": False,
                    "message": error.message if isinstance(error, AppError) else "Something went wrong.",
                }
            )
            if not isinstance(error, AppError):
                logger.error("assistant.action_failed", {"command": action["command"], "error": error})
    await _append(
        db,
        actor["userId"],
        thread_id,
        {
            "role": "user",
            "content": "I confirmed. Results:\n" + "\n".join(f"- {o['summary']}: {'done' if o['ok'] else 'failed'} ({o['message']})" for o in outcomes),
        },
    )
    return outcomes


async def visible_history(db: Db, actor: Actor) -> ThreadHistory:
    last = await _active_thread(db, actor["userId"])
    if last is None:
        return {"threadId": None, "messages": [], "pendingAction": None}
    rows = await _history(db, actor["userId"], last["threadId"])
    messages = []
    for m in rows:
        content = _content_of(m)
        shown_text = content if isinstance(content, str) else _text_of(content)
        if shown_text:
            messages.append({"role": m["role"], "text": shown_text})
    open_row = await maybe_one(
        db,
        repo.OPEN_SQL,
        [actor["userId"], last["threadId"]],
    )
    return {
        "threadId": last["threadId"],
        "messages": messages,
        "pendingAction": {"id": open_row["id"], "actions": [_to_card(a) for a in open_row["actions"]]} if open_row else None,
    }


async def new_thread(db: Db, actor: Actor) -> None:
    await db.query(repo.RESET_ACTIONS_SQL, [actor["userId"]])
    await db.query(repo.RESET_USER_SQL, [actor["userId"]])
