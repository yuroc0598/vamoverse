from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import timedelta
from typing import TYPE_CHECKING
from urllib.parse import quote, unquote

from app.core import clock, settings
from app.core.db import Db, db, maybe_one
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.repo import oauth as repo

if TYPE_CHECKING:
    from app.domains.connector.types import OAuthIdentity

SESSION_COOKIE_NAME = "better-auth.session_token"

_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"


def _random(length: int) -> str:
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def placeholder_email(identity_id: str) -> str:
    return f"oauth+{identity_id}@invalid"


async def ensure_oauth_user(db: Db, identity: OAuthIdentity) -> None:
    email = identity["email"] if identity["email"] is not None else placeholder_email(identity["id"])
    existing = await maybe_one(db, repo.OAUTH_USER_GET, [identity["id"]])
    if existing is not None:
        await db.query(repo.OAUTH_USER_UPDATE, [identity["id"], email, identity["name"]])
        return
    await db.query(repo.OAUTH_USER_INSERT, [identity["id"], email, identity["name"]])


async def ensure_resource_seed() -> None:
    url = config.mcp_resource_url()
    await db.query(repo.OAUTH_RESOURCE_SEED, [_random(32), url, url])


async def create_oauth_login_session(user_id: str) -> dict[str, object]:
    token = _random(32)
    expires_at = clock.now() + timedelta(seconds=config.OAUTH_LOGIN_SESSION_SECONDS)
    await db.query(repo.LOGIN_SESSION_INSERT, [_random(32), token, user_id, expires_at])
    await ensure_resource_seed()
    return {"token": token, "expiresAt": expires_at}


def oauth_session_cookie(token: str, max_age: int | None = None) -> str:
    age = config.OAUTH_LOGIN_SESSION_SECONDS if max_age is None else max_age
    signature = base64.b64encode(hmac.new(settings.secret("AUTH_SECRET").encode(), token.encode(), hashlib.sha256).digest()).decode("ascii")
    value = quote(f"{token}.{signature}", safe="-_.!~*'()")
    parts = [f"{SESSION_COOKIE_NAME}={value}", "Path=/", f"Max-Age={age}", "HttpOnly"]
    if settings.is_production():
        parts.append("Secure")
    parts.append("SameSite=Lax")
    return "; ".join(parts)


async def clear_oauth_login_sessions(db: Db, user_id: str) -> None:
    await db.query(repo.LOGIN_SESSIONS_CLEAR, [user_id])


async def read_login_session(db: Db, cookie: str) -> dict[str, object] | None:
    for part in (cookie or "").split(";"):
        name, _, value = part.strip().partition("=")
        if name.strip() != SESSION_COOKIE_NAME or not value:
            continue
        token, _, signature = unquote(value.strip()).rpartition(".")
        if not token or not signature:
            continue
        expected = base64.b64encode(hmac.new(settings.secret("AUTH_SECRET").encode(), token.encode(), hashlib.sha256).digest()).decode("ascii")
        if not hmac.compare_digest(_normalize_signature(signature), _normalize_signature(expected)):
            continue
        row = await maybe_one(db, repo.LOGIN_SESSION_GET, [token])
        if row is None or row["expiresAt"] <= clock.now():
            return None
        return row
    return None


def _normalize_signature(value: str) -> str:
    return value.replace("+", "-").replace("/", "_").rstrip("=")


async def delete_oauth_account_data(db: Db, user_id: str) -> None:
    for sql in repo.OAUTH_ACCOUNT_CLEAR:
        await db.query(sql, [user_id])
    await db.query(repo.OAUTH_USER_DELETE, [user_id])
