from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal, TypedDict

from fastapi import Request

from app.api.web_session import web_cookie_name
from app.core.db import db
from app.core.text import trim
from app.core.whitespace import SPACE
from app.domains.accounts.service.token_actor import auth_for_token

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, SessionKind


_BEARER = re.compile(f"Bearer(?:[{re.escape(SPACE)}]+([^\r\n\u2028\u2029]*))?$", re.IGNORECASE)


class Auth(TypedDict):
    actor: Actor
    kind: SessionKind
    via: Literal["cookie", "bearer"]
    authSessionKey: str


def bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization")
    if header is None:
        return None
    match = _BEARER.fullmatch(header)
    return trim(match.group(1) or "") if match else None


def session_token(request: Request) -> str | None:
    bearer = bearer_token(request)
    return (request.cookies.get(web_cookie_name()) if bearer is None else bearer) or None


async def resolve_auth(request: Request) -> Auth | None:
    token = session_token(request)
    found = await auth_for_token(db, token) if token else None
    if found is None:
        return None
    return {
        "actor": found["actor"],
        "kind": found["kind"],
        "via": "cookie" if bearer_token(request) is None else "bearer",
        "authSessionKey": found["authSessionKey"],
    }


async def current_actor(request: Request) -> Actor | None:
    auth = await resolve_auth(request)
    return auth["actor"] if auth else None
