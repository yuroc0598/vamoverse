from __future__ import annotations

import re
from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import client_auth, config
from app.domains.connector.mcp.oauth.instance import OAuthError, challenge_headers, rate_limit_failure, rate_limited
from app.domains.connector.mcp.oauth.token import invalidate_family
from app.domains.connector.mcp.oauth.token_mint import active_session_id, client_linked_resources
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from app.domains.connector.mcp.repo import oauth as repo


def _userinfo_challenge() -> str:
    return f'Bearer, DPoP algs="{" ".join(["EdDSA", "ES256", "ES512", "PS256", "RS256"])}"'


def _split_name(name: Any) -> dict[str, str]:
    if not isinstance(name, str) or not name:
        return {}
    parts = [part for part in name.split(" ") if part != ""]
    if len(parts) <= 1:
        return {}
    return {"given_name": " ".join(parts[:-1]), "family_name": parts[-1]}


def _terminal_invalid_token() -> OAuthError:
    return _bearer_401("invalid_token", "Invalid access token", 'Bearer error="invalid_token", error_description="Invalid access token"')


async def _validate_opaque(db: Db, token: str) -> dict[str, Any] | None:
    value = token
    if value.startswith(config.OAUTH_TOKEN_PREFIX):
        value = value[len(config.OAUTH_TOKEN_PREFIX) :]
    else:
        raise OAuthError("invalid_request", "opaque access token not found", 400)
    row = await maybe_one(db, repo.ACCESS_FULL_GET, [hash_oauth_token(config.OAUTH_TOKEN_PREFIX + value)])
    if row is None:
        raise OAuthError("invalid_token", "opaque access token not found", 400)
    if not row.get("expiresAt") or row["expiresAt"] < clock.now():
        return None
    if row.get("revoked"):
        return None
    resources = row.get("resources") if isinstance(row.get("resources"), list) else None
    if row.get("clientId"):
        client = await maybe_one(db, repo.OAUTH_CLIENT_GET, [row["clientId"]])
        if client is None or client.get("disabled"):
            return None
    session_id = row.get("sessionId")
    if session_id and await active_session_id(db, session_id) is None:
        return None
    userinfo_aud = f"{config.oauth_issuer()}/oauth2/userinfo"
    if resources is not None:
        if len(resources) > 64:
            return None
        for identifier in resources:
            if identifier == userinfo_aud:
                continue
            known = await maybe_one(db, repo.OAUTH_RESOURCE_GET, [identifier])
            if known is None:
                return None
    return row


def _parse_access_header(authorization: str | None) -> tuple[str | None, str | None]:
    if not authorization:
        return (None, None)
    value = authorization.strip()
    if not value:
        return (None, None)
    match = re.match(r"^([A-Za-z][A-Za-z0-9!#$%&'*+.^_`|~-]*)\s+(.+)$", value)
    if not match:
        return ("Unknown", value)
    scheme = match.group(1)
    token = match.group(2).strip()
    if scheme.lower() == "bearer":
        return ("Bearer", token)
    if scheme.lower() == "dpop":
        return ("DPoP", token)
    return ("Unknown", value)


def _dpop_challenge(error: str, description: str) -> dict[str, str]:
    return {
        "WWW-Authenticate": f'DPoP error="{error}", error_description="{description}", algs="EdDSA ES256 ES512 PS256 RS256"',
        "Access-Control-Expose-Headers": "WWW-Authenticate",
    }


def _bearer_401(error: str, description: str, challenge: str) -> OAuthError:
    return OAuthError(error, description, 401, {"WWW-Authenticate": challenge, "Access-Control-Expose-Headers": "WWW-Authenticate"}, True)


async def userinfo(db: Db, authorization: str | None, body_token: str | None, ip: str) -> dict[str, Any]:
    if rate_limited("oauth2/userinfo", ip, config.USERINFO_WINDOW_SECONDS, config.USERINFO_MAX):
        raise rate_limit_failure("oauth2/userinfo", ip, config.USERINFO_WINDOW_SECONDS)
    scheme, token = _parse_access_header(authorization)
    if token and body_token:
        raise OAuthError("invalid_request", "Multiple access token transport methods are not allowed", 400)
    token = token or body_token
    if not token:
        raise OAuthError(
            "invalid_request",
            "access token not found",
            401,
            {"WWW-Authenticate": _userinfo_challenge(), "Access-Control-Expose-Headers": "WWW-Authenticate"},
        )
    if scheme == "DPoP":
        raise OAuthError("invalid_token", "Invalid access token", 401, _dpop_challenge("invalid_token", "Invalid access token"), True)
    try:
        row = await _validate_opaque(db, token)
    except OAuthError as failure:
        raise _bearer_401("invalid_token", "Invalid access token", 'Bearer error="invalid_token", error_description="Invalid access token"') from failure
    if row is None:
        raise _bearer_401("invalid_token", "Invalid access token", 'Bearer error="invalid_token", error_description="Invalid access token"')
    raw_scopes = row.get("scopes")
    scopes: list[str] = [item for item in raw_scopes if isinstance(item, str)] if isinstance(raw_scopes, list) else []
    if "openid" not in scopes:
        raise OAuthError("invalid_scope", "Missing required scope", 400)
    user = await maybe_one(db, repo.USER_BASIC_GET, [row["userId"]])
    if row.get("userId") is None or user is None:
        raise OAuthError("invalid_request", "user not found", 400)
    claims: dict[str, Any] = {"sub": user["id"]}
    if "profile" in scopes:
        if user.get("name") is not None:
            claims["name"] = user["name"]
        if user.get("image") is not None:
            claims["picture"] = user["image"]
        claims.update(_split_name(user.get("name")))
    if "email" in scopes:
        if user.get("email") is not None:
            claims["email"] = user["email"]
        claims["email_verified"] = bool(user.get("emailVerified"))
    return claims


async def _introspect_access(db: Db, token: str, introspecting_client: str) -> dict[str, Any]:
    try:
        row = await _validate_opaque(db, token)
    except OAuthError:
        raise _terminal_invalid_token() from None
    if row is None:
        return {"active": False}
    raw_resources = row.get("resources")
    resources: list[str] = [item for item in raw_resources if isinstance(item, str)] if isinstance(raw_resources, list) else []
    if row.get("clientId") and introspecting_client != row["clientId"] and not await _linked_to_any(db, introspecting_client, resources):
        return {"active": False}
    user = await maybe_one(db, repo.USER_BASIC_GET, [row["userId"]]) if row.get("userId") else None
    raw_scopes = row.get("scopes")
    scopes = [item for item in raw_scopes if isinstance(item, str)] if isinstance(raw_scopes, list) else None
    audience = list(resources)
    if audience and scopes is not None and "openid" in scopes and f"{config.oauth_issuer()}/oauth2/userinfo" not in audience:
        audience.append(f"{config.oauth_issuer()}/oauth2/userinfo")
    payload: dict[str, Any] = {
        "active": True,
        "iss": config.oauth_issuer(),
        "aud": audience[0] if len(audience) == 1 else (audience or None),
        "client_id": row.get("clientId"),
        "azp": row.get("clientId"),
        "sub": user["id"] if user else None,
        "sid": row.get("sessionId"),
        "exp": int(row["expiresAt"].timestamp()),
        "iat": int(row["createdAt"].timestamp()),
        "scope": " ".join(scopes) if scopes is not None else None,
        "token_type": "Bearer",
    }
    return {key: value for key, value in payload.items() if value is not None}


async def _linked_to_any(db: Db, client_id: str, resources: list[str]) -> bool:
    if not resources:
        return False
    linked = set(await client_linked_resources(db, client_id))
    return any(item in linked for item in resources)


async def _introspect_refresh(db: Db, token: str, introspecting_client: str) -> dict[str, Any]:
    value = token
    if value.startswith(config.OAUTH_REFRESH_PREFIX):
        value = value[len(config.OAUTH_REFRESH_PREFIX) :]
    else:
        raise OAuthError("invalid_token", "refresh token not found", 400)
    row = await maybe_one(db, repo.REFRESH_FULL_GET, [hash_oauth_token(config.OAUTH_REFRESH_PREFIX + value)])
    if row is None:
        raise OAuthError("invalid_token", "token not found", 400)
    if not row.get("clientId") or row["clientId"] != introspecting_client:
        return {"active": False}
    if not row.get("expiresAt") or row["expiresAt"] < clock.now():
        return {"active": False}
    if row.get("revoked"):
        return {"active": False}
    if (
        await active_session_id(db, row.get("sessionId")) is None
        and "offline_access" not in (row.get("scopes") if isinstance(row.get("scopes"), list) else [])
        and bool(row.get("sessionId") or row.get("authorizationCodeId"))
    ):
        return {"active": False}
    user = await maybe_one(db, repo.USER_BASIC_GET, [row["userId"]]) if row.get("userId") else None
    session_id = await active_session_id(db, row.get("sessionId"))
    scopes = row.get("scopes") if isinstance(row.get("scopes"), list) else None
    payload: dict[str, Any] = {
        "active": True,
        "client_id": introspecting_client,
        "iss": config.oauth_issuer(),
        "sub": user["id"] if user else None,
        "sid": session_id,
        "exp": int(row["expiresAt"].timestamp()),
        "iat": int(row["createdAt"].timestamp()),
        "scope": " ".join(scopes) if scopes is not None else None,
        "token_type": "Bearer",
    }
    return {key: value for key, value in payload.items() if value is not None}


async def introspect(db: Db, body: dict[str, Any], authorization: str | None, ip: str, pairs: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    if rate_limited("oauth2/introspect", ip, config.INTROSPECT_WINDOW_SECONDS, config.INTROSPECT_MAX):
        raise rate_limit_failure("oauth2/introspect", ip, config.INTROSPECT_WINDOW_SECONDS)
    credentials = await client_auth.extract_client_credentials(db, authorization, body, pairs)
    client_id = credentials["clientId"] if credentials else None
    client_secret = credentials.get("clientSecret") if credentials and credentials["kind"] == "client_secret" else None
    auth_method = credentials["method"] if credentials else None
    pre_verified = bool(credentials and credentials["kind"] == "pre_verified")
    if not client_id or (not client_secret and not pre_verified):
        raise OAuthError("invalid_client", "missing required credentials", 401, challenge_headers('Basic realm="oauth"'))
    token = body.get("token")
    hint = body.get("token_type_hint")
    if hint not in ("access_token", "refresh_token"):
        hint = None
    if isinstance(token, str):
        token = client_auth.strip_token_scheme(token)
    if not token or not isinstance(token, str):
        raise OAuthError("invalid_request", "missing a required token for introspection", 400)
    client = await client_auth.validate_client_credentials(db, client_id, client_secret, None, auth_method, pre_verified)
    try:
        if hint is None or hint == "access_token":
            try:
                return await _introspect_access(db, token, client["clientId"])
            except OAuthError:
                if hint == "access_token":
                    raise
        if hint is None or hint == "refresh_token":
            try:
                return await _introspect_refresh(db, token, client["clientId"])
            except OAuthError:
                if hint == "refresh_token":
                    raise
        raise OAuthError("invalid_request", "token not found", 400)
    except OAuthError as failure:
        if failure.status == 400 or failure.error == "invalid_token":
            return {"active": False}
        raise


async def revoke_token(db: Db, body: dict[str, Any], authorization: str | None, ip: str, pairs: list[tuple[str, str]] | None = None) -> None:
    if rate_limited("oauth2/revoke", ip, config.REVOKE_WINDOW_SECONDS, config.REVOKE_MAX):
        raise rate_limit_failure("oauth2/revoke", ip, config.REVOKE_WINDOW_SECONDS)
    credentials = await client_auth.extract_client_credentials(db, authorization, body, pairs)
    client_id = credentials["clientId"] if credentials else None
    client_secret = credentials.get("clientSecret") if credentials and credentials["kind"] == "client_secret" else None
    auth_method = credentials["method"] if credentials else None
    pre_verified = bool(credentials and credentials["kind"] == "pre_verified")
    if not client_id:
        raise OAuthError("invalid_client", "missing required credentials", 401, challenge_headers('Basic realm="oauth"'))
    token = body.get("token")
    hint = body.get("token_type_hint")
    if hint not in ("access_token", "refresh_token"):
        hint = None
    if isinstance(token, str):
        token = client_auth.strip_token_scheme(token)
    if not token or not isinstance(token, str):
        raise OAuthError("invalid_request", "missing a required token for introspection", 400)
    client = await client_auth.validate_client_credentials(db, client_id, client_secret, None, auth_method, pre_verified)
    if hint is None or hint == "access_token":
        try:
            await _revoke_access_token(db, token, client["clientId"])
            return
        except OAuthError as failure:
            if hint == "access_token" or failure.error == "unsupported_token_type":
                raise
    if hint is None or hint == "refresh_token":
        try:
            await _revoke_refresh(db, token, client["clientId"])
            return
        except OAuthError:
            if hint == "refresh_token":
                raise
    raise OAuthError("invalid_request", "token not found", 400)


async def _revoke_access_token(db: Db, token: str, client_id: str) -> None:
    try:
        await _revoke_access(db, token, client_id)
    except OAuthError:
        raise OAuthError("invalid_request", "Invalid access token", 400) from None


async def _revoke_access(db: Db, token: str, client_id: str) -> None:
    if not token.startswith(config.OAUTH_TOKEN_PREFIX):
        raise OAuthError("invalid_request", "opaque access token not found", 400)
    row = await maybe_one(db, repo.ACCESS_FULL_GET, [hash_oauth_token(token)])
    if row is None:
        raise OAuthError("invalid_request", "opaque access token not found", 400)
    if not row.get("clientId") or row["clientId"] != client_id:
        return
    await db.query(repo.ACCESS_TOKEN_DELETE, [row["id"]])


async def _revoke_refresh(db: Db, token: str, client_id: str) -> None:
    value = token
    if value.startswith(config.OAUTH_REFRESH_PREFIX):
        value = value[len(config.OAUTH_REFRESH_PREFIX) :]
    else:
        raise OAuthError("invalid_token", "refresh token not found", 400)
    row = await maybe_one(db, repo.REFRESH_FULL_GET, [hash_oauth_token(config.OAUTH_REFRESH_PREFIX + value)])
    if row is None:
        raise OAuthError("invalid_request", "token not found", 400)
    if row.get("revoked"):
        if row.get("clientId") == client_id:
            await invalidate_family(db, client_id, row["userId"])
        raise OAuthError("invalid_request", "refresh token revoked", 400)
    if not row.get("clientId") or row["clientId"] != client_id:
        return
    rotated = await db.query(repo.REFRESH_TOKEN_REVOKE_ONE, [row["id"], clock.now()])
    if not rotated:
        await invalidate_family(db, client_id, row["userId"])
        raise OAuthError("invalid_request", "refresh token revoked", 400)
    await db.query(repo.ACCESS_TOKENS_DELETE_REFRESH, [row["id"]])
