from __future__ import annotations

import secrets
from datetime import timedelta
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from app.core import clock
from app.core import json as codec
from app.core.db import Db
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.oauth import tokens as oauth_tokens
from app.domains.connector.mcp.repo import oauth as repo

_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

AUTHORIZE_FIELD_ORDER = (
    "response_type",
    "request",
    "request_uri",
    "redirect_uri",
    "scope",
    "state",
    "client_id",
    "prompt",
    "display",
    "ui_locales",
    "max_age",
    "acr_values",
    "login_hint",
    "id_token_hint",
    "code_challenge",
    "code_challenge_method",
    "nonce",
    "claims",
    "dpop_jkt",
    "resource",
)

SET_SINGLE_KEYS = ("scope", "claims", "prompt", "max_age")


def stored_query(pairs: list[tuple[str, str]], flat: dict[str, Any]) -> dict[str, Any]:
    multi: dict[str, list[str]] = {}
    for key, value in pairs:
        multi.setdefault(key, []).append(value)
    shaped: dict[str, Any] = {}
    for key in AUTHORIZE_FIELD_ORDER:
        if key not in multi:
            continue
        if key in flat and key in SET_SINGLE_KEYS:
            shaped[key] = flat[key]
        elif key in flat:
            values = multi[key]
            shaped[key] = values[0] if len(values) == 1 else list(values)
    for key in multi:
        if key in AUTHORIZE_FIELD_ORDER or key in shaped:
            continue
        values = multi[key]
        shaped[key] = values[0] if len(values) == 1 else list(values)
    for key, value in flat.items():
        if key not in shaped:
            shaped[key] = value
    return shaped


def _random(length: int) -> str:
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def _random_letters(length: int) -> str:
    return "".join(secrets.choice(_LETTERS) for _ in range(length))


def _redirect(base: str, params: list[tuple[str, str]]) -> str:
    parts = urlsplit(base)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query.update(params)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _with_iss(params: list[tuple[str, str]], flat: dict[str, Any]) -> list[tuple[str, str]]:
    state = flat.get("state")
    if isinstance(state, str) and state:
        params.append(("state", state))
    params.append(("iss", config.oauth_issuer()))
    return params


async def issue_code_for_session(
    db: Db,
    pairs: list[tuple[str, str]],
    stored: dict[str, Any],
    session: dict[str, Any],
    resources: list[str],
) -> str:
    code = _random_letters(32)
    created = session["createdAt"]
    await db.query(
        repo.VERIFICATION_INSERT,
        [
            _random(32),
            oauth_tokens.hash_oauth_token(code),
            codec.text(
                {
                    "type": "authorization_code",
                    "query": stored_query(pairs, stored),
                    "userId": session["userId"],
                    "sessionId": session["id"],
                    "authTime": int(created.timestamp() * 1000),
                    "resource": resources,
                }
            ),
            clock.now() + timedelta(seconds=config.OAUTH_CODE_SECONDS),
        ],
    )
    base = stored.get("redirect_uri")
    params = _with_iss([("code", code)], stored)
    return _redirect(base if isinstance(base, str) else "", params)
