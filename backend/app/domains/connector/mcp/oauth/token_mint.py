from __future__ import annotations

import base64
import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from app.core import clock, settings
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import clients, config
from app.domains.connector.mcp.oauth import replay as oauth_replay
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from app.domains.connector.mcp.repo import oauth as repo

_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _random(length: int) -> str:
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def _random_letters(length: int) -> str:
    return "".join(secrets.choice(_LETTERS) for _ in range(length))


def _second(value: datetime) -> datetime:
    return value.replace(microsecond=0)


def code_challenge(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("utf-8")).digest()).rstrip(b"=").decode("ascii")


async def active_session_id(db: Db, session_id: str | None) -> str | None:
    if not session_id:
        return None
    row = await maybe_one(db, repo.SESSION_BY_ID, [session_id])
    if row is not None and row["expiresAt"] >= clock.now():
        return session_id
    return None


async def client_linked_resources(db: Db, client_id: str) -> list[str]:
    return [row["resourceId"] for row in await db.query(repo.OAUTH_CLIENT_RESOURCES, [client_id])]


async def issuance_policy(db: Db, client_id: str, requested_scopes: list[str], resources: list[str] | None) -> tuple[list[str], list[str] | None, int, int]:
    iat = int(clock.now().timestamp())
    access_exp = iat + config.OAUTH_ACCESS_SECONDS
    refresh_exp = iat + config.OAUTH_REFRESH_SECONDS
    if not resources:
        return (list(requested_scopes), None, access_exp, refresh_exp)
    await clients.ensure_resource(db)
    effective = list(requested_scopes)
    for identifier in dict.fromkeys(resources):
        userinfo_id = f"{settings.app_url()}/oauth2/userinfo"
        if identifier == userinfo_id:
            continue
        row = await maybe_one(db, repo.OAUTH_RESOURCE_GET, [identifier])
        if row is None:
            raise OAuthError("invalid_target", f"requested resource {identifier} is not configured", 400)
        if row.get("disabled"):
            raise OAuthError("invalid_target", f"requested resource {identifier} is disabled", 400)
        if identifier not in await client_linked_resources(db, client_id):
            raise OAuthError("invalid_target", f"client {client_id} is not linked to resource(s) {identifier}", 400)
        allowed = row.get("allowedScopes")
        if allowed is not None:
            intersection = [item for item in effective if item in set(allowed)]
            if not intersection:
                raise OAuthError("invalid_scope", f"none of the requested scopes are allowed for resource {identifier}", 400)
            effective = intersection
        if row.get("accessTokenTtl") is not None:
            access_exp = min(access_exp, iat + int(row["accessTokenTtl"]))
        if row.get("refreshTokenTtl") is not None:
            refresh_exp = min(refresh_exp, iat + int(row["refreshTokenTtl"]))
    return (effective, list(dict.fromkeys(resources)), access_exp, refresh_exp)


def _allows_grant(client: dict[str, Any], grant_type: str) -> bool:
    row = client.get("grantTypes")
    allowed = row if isinstance(row, list) and row else ["authorization_code"]
    if grant_type == "refresh_token" and "authorization_code" in allowed:
        return True
    return grant_type in allowed


def _claims_value(requested_claims: list[str] | None, existing_refresh: dict[str, Any] | None) -> str | None:
    if requested_claims:
        return codec.text(requested_claims)
    if existing_refresh is not None and isinstance(existing_refresh.get("requestedUserInfoClaims"), list) and existing_refresh["requestedUserInfoClaims"]:
        return codec.text(existing_refresh["requestedUserInfoClaims"])
    return None


@dataclass
class TokenAsk:
    scopes: list[str]
    resources: list[str] | None
    requested_claims: list[str] | None = None


@dataclass
class GrantState:
    session_id: str | None
    authorization_code_id: str | None = None
    auth_time: datetime | None = None
    reference_id: str | None = None
    original_resources: list[str] | None = None
    existing_refresh: dict[str, Any] | None = None


@dataclass
class Issuance:
    client: dict[str, Any]
    user_id: str
    session_id: str | None
    reference_id: str | None
    authorization_code_id: str | None
    auth_time: datetime | None
    effective: list[str]
    bound_resources: list[str] | None
    original_resources: list[str] | None
    claims_value: str | None
    access_exp: datetime
    refresh_exp: datetime
    stamp: datetime
    iat: int
    existing_refresh: dict[str, Any] | None


async def _insert_refresh(
    db: Db, issued: Issuance, stored_session_id: str | None, refresh_resources: list[str] | None, prior: dict[str, Any] | None
) -> tuple[str, str]:
    raw_refresh = f"{config.OAUTH_REFRESH_PREFIX}{_random_letters(32)}"
    refresh_id = _random(32)
    reference_id = prior.get("referenceId") if prior is not None else issued.reference_id
    authorization_code_id = prior.get("authorizationCodeId") if prior is not None else issued.authorization_code_id
    auth_time = prior.get("authTime") if prior is not None else issued.auth_time
    await db.query(
        repo.REFRESH_TOKEN_INSERT,
        [
            refresh_id,
            hash_oauth_token(raw_refresh),
            issued.client["clientId"],
            stored_session_id,
            issued.user_id,
            reference_id,
            authorization_code_id,
            codec.text(issued.effective),
            codec.text(refresh_resources) if refresh_resources is not None else None,
            auth_time,
            issued.claims_value,
            None,
            issued.refresh_exp,
            issued.stamp,
        ],
    )
    return raw_refresh, refresh_id


async def mint_tokens(db: Db, client: dict[str, Any], user_id: str, ask: TokenAsk, grant: GrantState) -> dict[str, Any]:
    iat = int(clock.now().timestamp())
    stamp = _second(datetime.fromtimestamp(iat, tz=UTC))
    effective, bound_resources, access_seconds, refresh_seconds = await issuance_policy(db, client["clientId"], ask.scopes, ask.resources)
    access_exp = _second(datetime.fromtimestamp(access_seconds, tz=UTC))
    refresh_exp = _second(datetime.fromtimestamp(refresh_seconds, tz=UTC))
    raw_access = f"{config.OAUTH_TOKEN_PREFIX}{_random_letters(32)}"
    claims_value = _claims_value(ask.requested_claims, grant.existing_refresh)
    issued = Issuance(
        client=client,
        user_id=user_id,
        session_id=grant.session_id,
        reference_id=grant.reference_id,
        authorization_code_id=grant.authorization_code_id,
        auth_time=grant.auth_time,
        effective=effective,
        bound_resources=bound_resources,
        original_resources=grant.original_resources,
        claims_value=claims_value,
        access_exp=access_exp,
        refresh_exp=refresh_exp,
        stamp=stamp,
        iat=iat,
        existing_refresh=grant.existing_refresh,
    )
    access_row = _access_row(issued, raw_access)
    raw_refresh: str | None = None
    refresh_id: str | None = None
    existing_refresh = grant.existing_refresh
    prior_scopes = existing_refresh.get("scopes") if existing_refresh and isinstance(existing_refresh.get("scopes"), list) else None
    wants_refresh = _allows_grant(client, "refresh_token") and ("offline_access" in (prior_scopes or []) or "offline_access" in effective)
    if wants_refresh and existing_refresh is not None and not grant.session_id:
        bound = "offline_access" not in effective and bool(existing_refresh.get("sessionId") or existing_refresh.get("authorizationCodeId"))
        if bound:
            raise OAuthError("invalid_grant", "invalid refresh token", 400)
    if wants_refresh:
        raw_refresh, refresh_id = await _rotated_refresh(db, issued)
    access_row["refreshId"] = refresh_id
    await _store_access_token(db, access_row)
    response = _token_response(raw_access, access_seconds, iat, raw_refresh, effective)
    await _store_replay(db, existing_refresh, refresh_id, effective, ask.resources, response)
    return response


async def _rotated_refresh(db: Db, issued: Issuance) -> tuple[str | None, str | None]:
    existing_refresh = issued.existing_refresh
    stored_session_id = existing_refresh.get("sessionId") if existing_refresh is not None else issued.session_id
    if existing_refresh is not None:
        refresh_resources = issued.bound_resources
    elif issued.original_resources is not None:
        refresh_resources = issued.original_resources
    else:
        refresh_resources = issued.bound_resources
    if existing_refresh is None:
        return await _insert_refresh(db, issued, stored_session_id, refresh_resources, None)
    rotated_at = issued.stamp
    replay_expires = _second(datetime.fromtimestamp(issued.iat + config.ROTATION_REPLAY_SECONDS, tz=UTC))
    rotated = await db.query(repo.REFRESH_TOKEN_ROTATE, [existing_refresh["id"], rotated_at, None, replay_expires])
    if not rotated:
        raise OAuthError("invalid_grant", "invalid refresh token", 400)
    carried = existing_refresh.get("resources") if isinstance(existing_refresh.get("resources"), list) else issued.bound_resources
    return await _insert_refresh(db, issued, stored_session_id, carried, existing_refresh)


def _access_row(issued: Issuance, raw_access: str) -> dict[str, Any]:
    return {
        "id": _random(32),
        "token": hash_oauth_token(raw_access),
        "clientId": issued.client["clientId"],
        "sessionId": issued.session_id,
        "userId": issued.user_id,
        "referenceId": issued.reference_id,
        "authorizationCodeId": issued.authorization_code_id,
        "scopes": codec.text(issued.effective),
        "resources": codec.text(issued.bound_resources) if issued.bound_resources is not None else None,
        "refreshId": None,
        "requestedUserInfoClaims": issued.claims_value,
        "confirmation": None,
        "expiresAt": issued.access_exp,
        "createdAt": issued.stamp,
    }


async def _store_access_token(db: Db, access_row: dict[str, Any]) -> None:
    await db.query(
        repo.ACCESS_TOKEN_INSERT,
        [
            access_row["id"],
            access_row["token"],
            access_row["clientId"],
            access_row["sessionId"],
            access_row["userId"],
            access_row["referenceId"],
            access_row["authorizationCodeId"],
            access_row["scopes"],
            access_row["resources"],
            access_row["refreshId"],
            access_row["requestedUserInfoClaims"],
            access_row["confirmation"],
            access_row["expiresAt"],
            access_row["createdAt"],
        ],
    )


def _token_response(raw_access: str, access_seconds: int, iat: int, raw_refresh: str | None, effective: list[str]) -> dict[str, Any]:
    response: dict[str, Any] = {
        "access_token": raw_access,
        "expires_in": access_seconds - iat,
        "expires_at": access_seconds,
        "token_type": "Bearer",
    }
    if raw_refresh is not None:
        response["refresh_token"] = raw_refresh
    response["scope"] = " ".join(effective)
    return response


async def _store_replay(
    db: Db,
    existing_refresh: dict[str, Any] | None,
    refresh_id: str | None,
    effective: list[str],
    resources: list[str] | None,
    response: dict[str, Any],
) -> None:
    if existing_refresh is not None and refresh_id is not None and config.ROTATION_REPLAY_SECONDS > 0:
        replay_response = dict(response)
        await db.query(
            repo.REFRESH_TOKEN_REPLAY_STORE,
            [existing_refresh["id"], oauth_replay.seal_replay({"request": oauth_replay.replay_request(effective, resources), "response": replay_response})],
        )
