from __future__ import annotations

import json
from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.connector.mcp import audit
from app.domains.connector.mcp.oauth import client_auth, config
from app.domains.connector.mcp.oauth import minor as oauth_minor
from app.domains.connector.mcp.oauth import replay as oauth_replay
from app.domains.connector.mcp.oauth import revoke as revoke_mod
from app.domains.connector.mcp.oauth.instance import OAuthError, rate_limit_failure, rate_limited
from app.domains.connector.mcp.oauth.token_mint import (
    GrantState,
    TokenAsk,
    active_session_id,
    code_challenge,
    issuance_policy,
    mint_tokens,
)
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token, resolve_oauth_token
from app.domains.connector.mcp.repo import oauth as repo

SUPPORTED_GRANT_TYPES = ("authorization_code", "refresh_token")


def _check_rate_limit(ip: str, window: int, limit: int) -> None:
    if rate_limited("oauth2/token", ip, window, limit):
        raise rate_limit_failure("oauth2/token", ip, window)


async def _reject_code(db: Db, code_id: str) -> None:
    await db.query(repo.ISSUED_TOKENS_DELETE.format(table="oauthAccessToken"), [code_id])
    await db.query(repo.ISSUED_TOKENS_DELETE.format(table="oauthRefreshToken"), [code_id])
    await db.query(repo.ISSUED_TOKENS_DELETE.format(table="oauthAccessToken"), [code_id])


async def _exchange_client(db: Db, body: dict[str, Any], authorization: str | None, pairs: list[tuple[str, str]] | None) -> tuple[dict[str, Any], str, Any]:
    credentials = await client_auth.extract_client_credentials(db, authorization, body, pairs)
    client_id = credentials["clientId"] if credentials else None
    client_secret = credentials.get("clientSecret") if credentials and credentials["kind"] == "client_secret" else None
    auth_method = credentials["method"] if credentials else None
    pre_verified = bool(credentials and credentials["kind"] == "pre_verified")
    if not client_id:
        raise OAuthError("invalid_request", "client_id is required", 400)
    code = body.get("code")
    if not code:
        raise OAuthError("invalid_request", "code is required", 400)
    verifier = body.get("code_verifier")
    if not verifier and not client_secret and not pre_verified:
        raise OAuthError("invalid_request", "Either code_verifier or client_secret is required", 400)
    client = await client_auth.validate_client_credentials(db, client_id, client_secret, "authorization_code", auth_method, pre_verified)
    return client, code, verifier


def _code_value(row: dict[str, Any]) -> dict[str, Any]:
    try:
        value = json.loads(row["value"])
    except ValueError:
        raise OAuthError("invalid_grant", "malformed verification value", 400) from None
    if not isinstance(value, dict) or value.get("type") != "authorization_code" or not isinstance(value.get("query"), dict):
        raise OAuthError("invalid_grant", "malformed verification value", 400)
    if not isinstance(value.get("userId"), str) or not isinstance(value.get("sessionId"), str):
        raise OAuthError("invalid_grant", "malformed verification value", 400)
    if "referenceId" in value and value["referenceId"] is not None and not isinstance(value["referenceId"], str):
        raise OAuthError("invalid_grant", "malformed verification value", 400)
    if "authTime" in value and value["authTime"] is not None and (isinstance(value["authTime"], bool) or not isinstance(value["authTime"], (int, float))):
        raise OAuthError("invalid_grant", "malformed verification value", 400)
    if (
        "resource" in value
        and value["resource"] is not None
        and (not isinstance(value["resource"], list) or not all(isinstance(item, str) for item in value["resource"]))
    ):
        raise OAuthError("invalid_grant", "malformed verification value", 400)
    return value


async def exchange_code(db: Db, body: dict[str, Any], authorization: str | None, pairs: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    client, code, verifier = await _exchange_client(db, body, authorization, pairs)
    client_id = client["clientId"]
    code_id = hash_oauth_token(code)
    row = await maybe_one(db, repo.VERIFICATION_GET_ID, [code_id])
    if row is None or row["expiresAt"] < clock.now():
        await _reject_code(db, code_id)
        raise OAuthError("invalid_grant", "invalid code", 400)
    value = _code_value(row)
    query = value["query"]
    if query.get("client_id") != client_id:
        raise OAuthError("invalid_grant", "invalid client_id", 400)
    bound_redirect = query.get("redirect_uri")
    redirect_uri = body.get("redirect_uri")
    if bound_redirect:
        if not redirect_uri:
            raise OAuthError("invalid_request", "redirect_uri is required", 400)
        if bound_redirect != redirect_uri:
            raise OAuthError("invalid_grant", "redirect_uri mismatch", 400)
    elif redirect_uri:
        raise OAuthError("invalid_grant", "redirect_uri mismatch", 400)
    resources = oauth_replay.resource_list(body.get("resource"))
    stored_resources = oauth_replay.resource_list(value.get("resource")) or oauth_replay.resource_list(query.get("resource"))
    effective_resources = resources if resources is not None else stored_resources
    if resources is not None and stored_resources is not None:
        for item in resources:
            if item not in set(stored_resources):
                raise OAuthError("invalid_target", "requested resource not authorized", 400)
    raw_scopes = query.get("scope")
    if not isinstance(raw_scopes, str):
        raise OAuthError("invalid_scope", "verification scope unset", 500)
    scopes = raw_scopes.split(" ")
    client_auth.validate_client_scopes(client, scopes)
    pkce_needed = clients_pkce_message(client, scopes, query.get("nonce"))
    if pkce_needed is not None and not verifier:
        raise OAuthError("invalid_request", "PKCE is required for this client", 400)
    challenge = query.get("code_challenge")
    if challenge or verifier:
        if challenge and not verifier:
            raise OAuthError("invalid_request", "code_verifier required because PKCE was used in authorization", 400)
        if verifier and not challenge:
            raise OAuthError("invalid_request", "code_verifier provided but PKCE was not used in authorization", 400)
        verifier_text = verifier if isinstance(verifier, str) else ""
        expect = code_challenge(verifier_text) if query.get("code_challenge_method") == "S256" else None
        if expect != challenge:
            raise OAuthError("invalid_grant", "code verification failed", 400)
    user_id = value.get("userId")
    user = await maybe_one(db, repo.USER_BASIC_GET, [user_id])
    if user_id is None or user is None:
        raise OAuthError("invalid_user", "missing user, user may have been deleted", 400)
    session = await maybe_one(db, repo.SESSION_BY_ID, [value.get("sessionId")])
    if session is None or session["expiresAt"] < clock.now():
        raise OAuthError("invalid_request", "session no longer exists", 400)
    auth_time = oauth_replay.normalize_auth_time(value.get("authTime")) or session.get("createdAt")
    consumed = await db.query(repo.VERIFICATION_CONSUME, [code_id])
    if not consumed or consumed[0].get("id") != row["id"]:
        await _reject_code(db, code_id)
        raise OAuthError("invalid_grant", "invalid code", 400)
    return await mint_tokens(
        db,
        client,
        user_id,
        TokenAsk(scopes, effective_resources),
        GrantState(session["id"], code_id, auth_time, value.get("referenceId"), stored_resources),
    )


def clients_pkce_message(client: dict[str, Any], scopes: list[str], nonce: Any) -> str | None:
    if client.get("tokenEndpointAuthMethod") == "none":
        return "pkce is required for public clients"
    if "offline_access" in scopes and not (isinstance(nonce, str) and nonce and "openid" in scopes):
        return "pkce or OIDC nonce is required when requesting offline_access scope"
    if client.get("requirePKCE") is not False:
        return "pkce is required for this client"
    return None


async def invalidate_family(db: Db, client_id: str, user_id: str) -> None:
    await db.query(repo.FAMILY_ACCESS_DELETE, [client_id, user_id])
    await db.query(repo.FAMILY_REFRESH_DELETE, [client_id, user_id])
    await db.query(repo.FAMILY_ACCESS_DELETE, [client_id, user_id])


async def _refresh_client(db: Db, body: dict[str, Any], authorization: str | None, pairs: list[tuple[str, str]] | None) -> tuple[dict[str, Any], str]:
    credentials = await client_auth.extract_client_credentials(db, authorization, body, pairs)
    client_id = credentials["clientId"] if credentials else None
    client_secret = credentials.get("clientSecret") if credentials and credentials["kind"] == "client_secret" else None
    auth_method = credentials["method"] if credentials else None
    pre_verified = bool(credentials and credentials["kind"] == "pre_verified")
    if not client_id:
        raise OAuthError("invalid_request", "Missing required client_id", 400)
    raw_refresh = body.get("refresh_token")
    if not raw_refresh:
        raise OAuthError("invalid_request", "Missing a required refresh_token for refresh_token grant", 400)
    client = await client_auth.validate_client_credentials(db, client_id, client_secret, "refresh_token", auth_method, pre_verified)
    return client, str(raw_refresh)


async def _refresh_replay(
    db: Db, client_id: str, refresh: dict[str, Any], requested: list[str] | None, resources: list[str] | None, stored_resources: list[str] | None
) -> dict[str, Any]:
    raw_scopes = refresh.get("scopes")
    stored_scopes = raw_scopes if isinstance(raw_scopes, list) else []
    in_grace = bool(refresh.get("rotatedAt") and refresh.get("rotationReplayExpiresAt") and refresh["rotationReplayExpiresAt"] >= clock.now())
    if in_grace:
        stored = refresh.get("rotationReplayResponse")
        replay = oauth_replay.open_replay(stored) if isinstance(stored, str) else None
        replay = oauth_replay.valid_replay(replay)
        replay_resources = resources if resources is not None else stored_resources
        scopes_now, _, _, _ = await issuance_policy(db, client_id, requested if requested is not None else stored_scopes, replay_resources)
        want = {"effectiveScopes": sorted(set(scopes_now)), **({"requestedResources": sorted(set(replay_resources))} if replay_resources else {})}
        if (
            replay is not None
            and isinstance(replay.get("request"), dict)
            and isinstance(replay.get("response"), dict)
            and oauth_replay.same_replay(replay["request"].get("effectiveScopes"), want["effectiveScopes"])
            and oauth_replay.same_replay(replay["request"].get("requestedResources"), want.get("requestedResources"))
        ):
            answer = dict(replay["response"])
            answer["expires_in"] = max(0, int(answer.get("expires_at", 0)) - int(clock.now().timestamp()))
            return answer
        raise OAuthError("invalid_grant", "invalid refresh token", 400)
    await invalidate_family(db, client_id, refresh["userId"])
    raise OAuthError("invalid_grant", "invalid refresh token", 400)


async def exchange_refresh(db: Db, body: dict[str, Any], authorization: str | None, pairs: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    client, raw_refresh = await _refresh_client(db, body, authorization, pairs)
    client_id = client["clientId"]
    token = raw_refresh
    if token.startswith(config.OAUTH_REFRESH_PREFIX):
        token = token[len(config.OAUTH_REFRESH_PREFIX) :]
    else:
        raise OAuthError("invalid_token", "refresh token not found", 400)
    refresh = await maybe_one(db, repo.REFRESH_FULL_GET, [hash_oauth_token(config.OAUTH_REFRESH_PREFIX + token)])
    if refresh is None:
        raise OAuthError("invalid_grant", "session not found", 400)
    if not refresh.get("clientId") or refresh["clientId"] != client_id:
        raise OAuthError("invalid_grant", "invalid refresh token", 400)
    if not refresh.get("expiresAt") or refresh["expiresAt"] < clock.now():
        raise OAuthError("invalid_grant", "invalid refresh token", 400)
    resources = oauth_replay.resource_list(body.get("resource"))
    stored_resources = refresh.get("resources") if isinstance(refresh.get("resources"), list) else None
    if resources is not None and stored_resources is not None:
        for item in resources:
            if item not in set(stored_resources):
                raise OAuthError("invalid_target", "requested resource invalid", 400)
    raw_scopes = refresh.get("scopes")
    stored_scopes = raw_scopes if isinstance(raw_scopes, list) else []
    scope_text = body.get("scope")
    requested = scope_text.split(" ") if isinstance(scope_text, str) else None
    if requested is not None:
        valid = set(stored_scopes)
        for item in requested:
            if item not in valid:
                raise OAuthError("invalid_scope", f"unable to issue scope {item}", 400)
    client_auth.validate_client_scopes(client, requested if requested is not None else stored_scopes)
    session_id = await active_session_id(db, refresh.get("sessionId"))
    ended = not session_id and "offline_access" not in stored_scopes and bool(refresh.get("sessionId") or refresh.get("authorizationCodeId"))
    if ended:
        raise OAuthError("invalid_grant", "invalid refresh token", 400)
    if refresh.get("revoked"):
        return await _refresh_replay(db, client_id, refresh, requested, resources, stored_resources)
    user = await maybe_one(db, repo.USER_BASIC_GET, [refresh["userId"]])
    if user is None:
        raise OAuthError("invalid_request", "user not found", 400)
    effective, _bound_resources, _, _ = await issuance_policy(
        db, client_id, requested if requested is not None else stored_scopes, resources if resources is not None else stored_resources
    )
    return await mint_tokens(
        db,
        client,
        refresh["userId"],
        TokenAsk(effective, resources if resources is not None else stored_resources),
        GrantState(session_id, auth_time=oauth_replay.normalize_auth_time(refresh.get("authTime")), existing_refresh=refresh),
    )


async def token_endpoint(db: Db, body: dict[str, Any], authorization: str | None, ip: str, pairs: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    _check_rate_limit(ip, config.TOKEN_WINDOW_SECONDS, config.TOKEN_MAX)
    grant_type = body.get("grant_type")
    if not isinstance(grant_type, str):
        raise OAuthError("invalid_request", "grant_type must be a string", 400)
    if grant_type not in SUPPORTED_GRANT_TYPES:
        raise OAuthError("unsupported_grant_type", f"unsupported grant_type {grant_type}", 400)
    if grant_type == "authorization_code":
        return await exchange_code(db, body, authorization, pairs)
    return await exchange_refresh(db, body, authorization, pairs)


async def token_grant_with_assistant_gate(
    db: Db, pairs: list[tuple[str, str]], body: dict[str, Any], authorization: str | None, ip: str
) -> dict[str, Any] | None:
    first = next((value for key, value in pairs if key == "grant_type"), None)
    refresh_raw = next((value for key, value in pairs if key == "refresh_token"), None)
    if first != "refresh_token" or not refresh_raw:
        return None
    resolved = await resolve_oauth_token(db, refresh_raw)
    if resolved is None:
        return None
    block = await oauth_minor.consent_block_for(db, resolved["userId"])
    if block["blocked"]:
        await revoke_mod.revoke_assistant_grant(db, resolved["userId"], resolved["clientId"])
        raise OAuthError("access_denied", "Assistant access needs an adult account.", 400, error_first=True)
    try:
        answer = await token_endpoint(db, body, authorization, ip, pairs)
    except OAuthError as failure:
        await audit.log_mcp_audit(
            db,
            grant_id=resolved["clientId"],
            user_id=resolved["userId"],
            tool="oauth",
            command="token.refresh",
            input={"clientId": resolved["clientId"]},
            status="error",
            error_reason=failure.error,
        )
        raise
    await audit.log_mcp_audit(
        db,
        grant_id=resolved["clientId"],
        user_id=resolved["userId"],
        tool="oauth",
        command="token.refresh",
        input={"clientId": resolved["clientId"]},
        status="ok",
    )
    return answer
