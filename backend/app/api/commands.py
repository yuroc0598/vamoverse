import time
from typing import Any

from fastapi import APIRouter, Request, Response

from app.api.dev_requests import note_dev_request
from app.api.http import INTERNAL, error_reply, from_website, is_same_origin, mark_private, reply, request_id, request_ip, require_same_site
from app.api.methods import MethodsRoute
from app.api.session import bearer_token, resolve_auth, session_token
from app.api.trace import activity_trace, after_activity
from app.api.web_session import drop_web_session, is_browser, keep_web_session, session_of
from app.commands.registry import Command, Context, get_command
from app.commands.runner import is_quiet, run_command
from app.core import background
from app.core import json as codec
from app.core.activity.record import record_command_failed
from app.core.db import db
from app.core.errors import AppError, fail
from app.core.log import logger
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.notifications.service.dispatcher import deliver_pending
from app.shared.wording import ERROR_REASONS

router = APIRouter(route_class=MethodsRoute)

PRIVATE_WHEN_SIGNED_IN = frozenset({"schedule.public", "messages.searchThread", "messages.openSearchHit", "find.search", "players.search", "players.profile"})
SIGN_IN_COMMANDS = frozenset({
    "auth.start", "auth.sendCode", "auth.verifyCode", "auth.sendIntentCode", "auth.verifyIntentCode", "auth.completeSignUp", "auth.signIn", "auth.refresh",
    "auth.signOut", "auth.signOutWithProof",
})  # fmt: skip


async def read_body(request: Request) -> Any:
    try:
        return codec.loads(await request.body())
    except ValueError as error:
        raise fail.bad_request("Request body must be JSON.") from error


async def _website_context(request: Request) -> Context:
    auth = await resolve_auth(request)
    return Context(db=db, actor=auth["actor"] if auth else None)


async def _context(request: Request, name: str, command: Command | None, rid: str) -> Context:
    if not is_same_origin(request):
        raise fail.forbidden("Cross-site request blocked.")
    bearer, token = bearer_token(request), session_token(request)
    if bearer is None and token:
        require_same_site(request, json=True)
    auth = await resolve_auth(request)
    if (
        command
        and "qr" in command.tags
        and auth
        and auth["via"] == "cookie"
        and not chat_boundary_matches(auth["authSessionKey"], request.headers.get("x-vamo-qr-session"))
    ):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})
    if auth and not is_quiet(command):
        note_dev_request(request, auth["actor"]["userId"])
    if auth is None and bearer and name not in SIGN_IN_COMMANDS:
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_expired"})
    trace = {} if is_quiet(command) else activity_trace(request)
    return Context(
        db=db,
        actor=auth["actor"] if auth else None,
        ip=request_ip(request),
        request_id=rid,
        token=token,
        client="web" if is_browser(request) else "app",
        user_agent=request.headers.get("user-agent"),
        auth_kind=auth["kind"] if auth else None,
        auth_via=auth["via"] if auth else None,
        auth_session_key=auth["authSessionKey"] if auth else None,
        **trace,
    )


def _finish(name: str, command: Command | None, result: Any, context: Context, request: Request) -> Response:
    if command and command.mutates and command.pumps_delivery and ("qr" not in command.tags or (isinstance(result, dict) and result.get("state") == "sent")):
        background.after("deliver", deliver_pending(db))
    session = session_of(name, result)
    if session and is_browser(request):
        response = reply({"data": {**result, "session": None}})
        keep_web_session(response, session)
        return response
    response = reply({"data": result})
    if is_quiet(command) or (context.actor and name in PRIVATE_WHEN_SIGNED_IN):
        mark_private(response, ["Authorization", "Cookie"])
    if command and "provider-feed" in command.tags:
        response.headers["Referrer-Policy"] = "no-referrer"
    if name == "auth.signOut" and is_browser(request):
        drop_web_session(response)
    return response


async def _run_for_website(name: str, request: Request) -> Response:
    try:
        return reply({"data": await run_command(name, await read_body(request), await _website_context(request))})
    except Exception as error:
        return error_reply(error, request_id(request), "commands.failed")


@router.post("/api/commands/{name}")
async def run(name: str, request: Request) -> Response:
    if from_website(request):
        return await _run_for_website(name, request)
    command, rid, started = get_command(name), request_id(request), time.perf_counter()
    quiet = is_quiet(command)
    if not quiet:
        after_activity()
    context = None
    try:
        checked = await _context(request, name, command, rid)
        await enforce_rate_limit(db, f"cmd:{checked.actor['userId'] if checked.actor else checked.ip or 'anon'}", 240, 60)
        body = await read_body(request)
        context = checked
        return _finish(name, command, await run_command(name, body, context), context, request)
    except Exception as error:
        if context is None and not quiet:
            trace = Context(db=db, actor=None, client="web" if is_browser(request) else "app", request_id=rid, **activity_trace(request))
            record_command_failed(name, trace, (time.perf_counter() - started) * 1000, error)
        feed = command is not None and "provider-feed" in command.tags
        if feed and not isinstance(error, AppError):
            logger.error("calendar.provider_feed_command_failed")
        response = reply(INTERNAL, 500) if quiet and not isinstance(error, AppError) else error_reply(error, rid, "commands.failed")
        if quiet:
            mark_private(response, ["Authorization", "Cookie"])
        if feed:
            response.headers["Referrer-Policy"] = "no-referrer"
        return response
