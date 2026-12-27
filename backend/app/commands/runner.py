from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any

from pydantic import ValidationError

from app.commands.input_errors import invalid_input
from app.commands.registry import Command, Context, get_command
from app.core.activity.record import record_command_failed, record_command_ok, safely_forget, safely_who_to_forget
from app.core.db import db
from app.core.errors import fail
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.bookings.service.sweep import release_expired_holds
from app.domains.todo.service.pending_cards import enqueue_pending
from app.domains.todo.service.pending_synth import capture_prestate
from app.domains.todo.service.todo_completion import WATCHED, changed_by_this_run, record_completion, watch_completion
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor

PHONE_NOT_VERIFIED = "Verify your mobile number to continue."
LEVEL_REQUIRED = "Add your rating or level to continue."
SHOWS_HOLDS = frozenset({
    "calendar.list", "calendar.days", "calendar.weeks", "todo.list", "payments.toPay", "events.mine", "events.registration", "events.registrations",
    "events.get", "events.view", "sessions.get", "sessions.roster", "sessions.view", "bookings.get", "bookings.mine", "bookings.admit", "events.admit",
    "day.cancelPreview", "day.cancel", "offerings.get", "money.summary", "coach.todo",
})  # fmt: skip
DURING_RESET = frozenset({"account.setPassword", "account.me", "devices.unregister"})
QUIET = frozenset({"qr", "provider-feed"})


def is_quiet(command: Command | None) -> bool:
    return command is not None and bool(command.tags & QUIET)


def _gate(command: Command, actor: Actor) -> None:
    if command.verified_phone == "exempt":
        return
    if not actor["phoneVerified"]:
        raise fail.forbidden(PHONE_NOT_VERIFIED, {"reason": "phone_not_verified"})
    if command.level_gate == "exempt":
        return
    if actor["next"] != "done":
        raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})
    if actor["needsRatingOrTier"]:
        raise fail.forbidden(LEVEL_REQUIRED, {"reason": "level_required"})


def _during_reset(command: Command, actor: Actor | None) -> Actor | None:
    if actor is None or not actor.get("resettingPassword"):
        return actor
    if command.name in DURING_RESET or command.name.startswith("auth."):
        return actor
    if command.access == "public":
        return None
    raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})


def _authorize(command: Command, actor: Actor | None) -> None:
    if command.access == "public":
        if command.verified_phone == "required" and actor:
            _gate(command, actor)
        return
    if actor is None:
        raise fail.unauthorized()
    _gate(command, actor)
    if command.access == "provider" and not actor["providerId"]:
        raise fail.forbidden("Set up your coaching or hitting profile first.")
    if command.access == "admin" and not actor["isAdmin"]:
        raise fail.forbidden()


def _guard_chat_boundary(command: Command, body: Any, context: Context) -> None:
    if not command.chat_boundary or context.auth_kind != "web":
        return
    given = body.get("chatBoundary") if isinstance(body, dict) else None
    if command.chat_boundary == "web-session-if-sent" and not (isinstance(body, dict) and "chatBoundary" in body):
        return
    if not context.auth_session_key or not chat_boundary_matches(context.auth_session_key, given):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})


async def _execute(name: str, body: Any, context: Context) -> tuple[Any, Any]:
    command = get_command(name)
    if command is None:
        raise fail.not_found("Action")
    actor = _during_reset(command, context.actor)
    _authorize(command, actor)
    context = context.acting_as(actor)
    _guard_chat_boundary(command, body, context)
    body = {} if body is None else body
    try:
        data = command.input.validate_python(body)
    except ValidationError as error:
        raise invalid_input(error, body) from error
    if name in SHOWS_HOLDS:
        await release_expired_holds(db)
    prestate: dict[str, Any] = {}
    if name in WATCHED:
        try:
            prestate = await capture_prestate(db, name, data.plain())
        except Exception:
            prestate = {}
    watch = await watch_completion(name, actor)
    result = await command.run(context, data)
    executed = {**data.plain(), **prestate}
    if watch:
        await record_completion(watch, executed, result)
    elif name in WATCHED and actor is not None and changed_by_this_run(name, result):
        await enqueue_pending(actor["userId"], name, executed, None)
    return data, result


async def run_command(name: str, body: Any, context: Context) -> Any:
    if is_quiet(get_command(name)):
        return (await _execute(name, body, context))[1]
    started = time.perf_counter()
    try:
        forget = await safely_who_to_forget(db, name, context.actor, body)
        data, result = await _execute(name, body, context)
        record_command_ok(name, context, (time.perf_counter() - started) * 1000, data.plain(), result)
        if forget:
            await safely_forget(db, forget)
        return result
    except Exception as error:
        record_command_failed(name, context, (time.perf_counter() - started) * 1000, error)
        raise
