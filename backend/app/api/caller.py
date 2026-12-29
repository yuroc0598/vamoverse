from dataclasses import dataclass, replace
from typing import Annotated, Literal

from fastapi import Depends, Request

from app.api.dev_requests import note_dev_request
from app.api.http import from_website, is_same_origin, request_id, request_ip, require_same_site
from app.api.session import bearer_token, resolve_auth, session_token
from app.api.trace import activity_trace
from app.api.web_session import is_browser
from app.core.db import db
from app.core.errors import fail
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.types import Actor, SessionKind


@dataclass(frozen=True)
class Caller:
    actor: Actor | None = None
    sign_in_expired: bool = False
    auth_kind: SessionKind | None = None
    auth_session_key: str | None = None
    token: str | None = None
    client: Literal["app", "web"] = "app"
    ip: str | None = None
    user_agent: str | None = None
    request_id: str = "server"
    session_id: str | None = None
    action_id: str | None = None
    app_version: str | None = None


def _has_body(request: Request) -> bool:
    return request.headers.get("content-length", "0") != "0" or "transfer-encoding" in request.headers


async def caller(request: Request) -> Caller:
    inside_who = getattr(request.state, "inside", None)
    if isinstance(inside_who, Caller):
        request.state.caller = inside_who
        return inside_who
    page = from_website(request)
    if not page and not is_same_origin(request):
        raise fail.forbidden("Cross-site request blocked.")
    auth = await resolve_auth(request)
    if auth and auth["via"] == "cookie" and not page and request.method != "GET":
        require_same_site(request, json=_has_body(request))
    found = Caller(
        actor=auth["actor"] if auth else None,
        sign_in_expired=auth is None and bearer_token(request) is not None,
        auth_kind=auth["kind"] if auth else None,
        auth_session_key=auth["authSessionKey"] if auth else None,
        token=session_token(request),
        client="web" if page or is_browser(request) else "app",
        ip=request_ip(request),
        user_agent=request.headers.get("user-agent"),
        request_id=request_id(request),
        **activity_trace(request),
    )
    request.state.caller = found
    if not page:
        who = found.actor["userId"] if found.actor else found.ip or "anon"
        note_dev_request(request, who)
        await enforce_rate_limit(db, f"cmd:{who}", 240, 60)
    return found


def forget_caller(request: Request) -> None:
    request.state.caller = replace(request.state.caller, actor=None, session_id=None, action_id=None)


CallerDep = Annotated[Caller, Depends(caller)]
