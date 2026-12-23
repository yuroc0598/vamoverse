from __future__ import annotations

import base64
import hashlib
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, db, maybe_one
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.repo import oauth as repo

if TYPE_CHECKING:
    from app.domains.connector.types import OAuthTokenRef, TokenSource


def hash_oauth_token(raw: str) -> str:
    token = raw
    token = token.removeprefix(config.OAUTH_TOKEN_PREFIX)
    token = token.removeprefix(config.OAUTH_REFRESH_PREFIX)
    return base64.urlsafe_b64encode(hashlib.sha256(token.encode("utf-8")).digest()).rstrip(b"=").decode("ascii")


async def resolve_oauth_token(dbh: Db, raw: str) -> OAuthTokenRef | None:
    if not raw or not isinstance(raw, str):
        return None
    hashed = hash_oauth_token(raw)
    table = "oauthRefreshToken" if raw.startswith(config.OAUTH_REFRESH_PREFIX) else "oauthAccessToken"
    row = await maybe_one(dbh, repo.token_lookup(table), [hashed])
    if row is None:
        return None
    if row["expiresAt"] <= clock.now():
        return None
    return {"userId": row["userId"], "clientId": row["clientId"], "expiresAt": row["expiresAt"]}


def oauth_token_source(dbh: Db | None = None) -> TokenSource:
    handle = dbh if dbh is not None else db

    async def resolve(raw: str) -> dict[str, object] | None:
        if not raw:
            return None
        ref = await resolve_oauth_token(handle, raw)
        return {"userId": ref["userId"], "clientId": ref["clientId"], "expiresAt": ref["expiresAt"]} if ref else None

    source: TokenSource = {"resolve": resolve}
    return source
