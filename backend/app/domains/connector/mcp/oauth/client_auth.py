from __future__ import annotations

import base64
import hmac
import re
from typing import Any
from urllib.parse import parse_qsl

from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import assertion as oauth_assertion
from app.domains.connector.mcp.oauth import clients as oauth_clients
from app.domains.connector.mcp.oauth.instance import OAuthError, challenge_headers, invalid_client
from app.domains.connector.mcp.repo import oauth as repo


def _form_decode(value: str) -> str:
    found = dict(parse_qsl(f"v={value}", keep_blank_values=True))
    if "v" not in found:
        raise ValueError("bad form value")
    return found["v"]


def _decode_basic(authorization: str) -> tuple[str, str]:
    match = re.match(r"^Basic +(.*)$", authorization, re.IGNORECASE | re.DOTALL)
    if not match:
        raise ValueError("not basic")
    try:
        decoded = base64.b64decode(match.group(1), validate=True).decode("utf-8")
    except Exception:
        raise ValueError("bad base64") from None
    separator = decoded.find(":")
    if separator < 0:
        raise ValueError("no separator")
    client_id = decoded[:separator]
    secret = decoded[separator + 1 :]
    if not client_id or not secret:
        raise ValueError("empty half")
    return _form_decode(client_id), _form_decode(secret)


def _invalid_scheme(scheme: str | None) -> OAuthError:
    if not scheme:
        return OAuthError("invalid_request", "Invalid authorization header format", 400, error_first=True)
    return OAuthError("invalid_client", "unsupported authorization scheme", 401, challenge_headers(scheme))


_AUTH_FIELDS = ("client_secret", "client_assertion", "client_assertion_type")


def _auth_failed(description: str) -> OAuthError:
    return OAuthError("invalid_request", description, 400, error_first=True)


def normalize_client_auth(authorization: str | None, pairs: list[tuple[str, str]] | None, body: dict[str, Any]) -> dict[str, Any]:
    effective: dict[str, Any] = dict(body)
    client_id = body.get("client_id")
    if client_id is not None and client_id != "" and not isinstance(client_id, str):
        raise _auth_failed("client_id must be a string")
    fields: dict[str, str] = {}
    for field in _AUTH_FIELDS:
        if field in body:
            value = body[field]
            if value is None or value == "":
                continue
            if not isinstance(value, str):
                raise _auth_failed(f"{field} must be a string")
            fields[field] = value
    if pairs is not None:
        ids = [value for key, value in pairs if key == "client_id" and value != ""]
        if len(ids) > 1:
            raise _auth_failed("client_id must not be repeated")
        if ids or any(key == "client_id" for key, _value in pairs):
            client_id = ids[0] if ids else None
        for field in _AUTH_FIELDS:
            values = [value for key, value in pairs if key == field and value != ""]
            if len(values) > 1:
                raise _auth_failed(f"{field} must not be repeated")
            if len(values) == 1:
                fields[field] = values[0]
    has_secret = "client_secret" in fields
    has_assertion = "client_assertion" in fields or "client_assertion_type" in fields
    if (authorization and (has_secret or has_assertion)) or (has_secret and has_assertion):
        raise _auth_failed("A request must use only one client authentication method")
    effective["client_id"] = client_id
    for field in _AUTH_FIELDS:
        effective[field] = fields.get(field)
    return effective


async def extract_client_credentials(
    db: Db, authorization: str | None, body: dict[str, Any], pairs: list[tuple[str, str]] | None = None
) -> dict[str, Any] | None:
    normalized = normalize_client_auth(authorization, pairs, body)
    if normalized.get("client_assertion_type") or normalized.get("client_assertion"):
        if not normalized.get("client_assertion") or not normalized.get("client_assertion_type"):
            raise OAuthError("invalid_client", "client_assertion and client_assertion_type must both be provided", 400)
        client_id = await oauth_assertion.verify_client_assertion(
            db, normalized["client_assertion"], normalized["client_assertion_type"], normalized.get("client_id")
        )
        return {"kind": "pre_verified", "method": "private_key_jwt", "clientId": client_id}
    if authorization and not re.match(r"^Basic +", authorization, re.IGNORECASE):
        scheme = re.match(r"^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)(?=\s|$)", authorization or "")
        raise _invalid_scheme(scheme.group(1) if scheme else None)
    if authorization and re.match(r"^Basic +", authorization, re.IGNORECASE):
        try:
            client_id, secret = _decode_basic(authorization)
        except ValueError:
            raise invalid_client("invalid authorization header format", basic=True) from None
        return {"kind": "client_secret", "method": "client_secret_basic", "clientId": client_id, "clientSecret": secret}
    if normalized.get("client_id") and normalized.get("client_secret"):
        return {
            "kind": "client_secret",
            "method": "client_secret_post",
            "clientId": normalized["client_id"],
            "clientSecret": normalized["client_secret"],
        }
    if normalized.get("client_id"):
        return {"kind": "public", "method": "none", "clientId": normalized["client_id"]}
    return None


def strip_token_scheme(token: str) -> str:
    if re.match(r"^Bearer +", token, re.IGNORECASE):
        return re.sub(r"^Bearer +", "", token, flags=re.IGNORECASE)
    return token


async def validate_client_credentials(
    db: Db, client_id: str, client_secret: str | None, grant_type: str | None, auth_method: str | None, pre_verified: bool = False
) -> dict[str, Any]:
    row = await maybe_one(db, repo.OAUTH_CLIENT_GET, [client_id])
    if row is None:
        raise invalid_client("client not found", basic=auth_method == "client_secret_basic")
    if row["disabled"]:
        raise invalid_client("client is disabled", basic=auth_method == "client_secret_basic")
    registered = row["tokenEndpointAuthMethod"] or "client_secret_basic"
    if auth_method and registered != auth_method:
        raise invalid_client(f"client registered for {registered} cannot use {auth_method}", basic=auth_method == "client_secret_basic")
    method = row["tokenEndpointAuthMethod"]
    if method == "private_key_jwt" and not pre_verified:
        raise OAuthError("invalid_client", f"client registered for {method} must use client_assertion", 400)
    if not pre_verified:
        if method != "none" and not client_secret:
            raise invalid_client("client secret must be provided", basic=auth_method == "client_secret_basic")
        if client_secret and not row["clientSecret"]:
            raise invalid_client("public client, client secret should not be received", basic=auth_method == "client_secret_basic")
        if client_secret:
            try:
                expected = oauth_clients.decrypt_client_secret(row["clientSecret"])
            except Exception:
                expected = None
            if expected is None or not hmac.compare_digest(expected, client_secret):
                raise invalid_client("invalid client_secret", basic=auth_method == "client_secret_basic")
    scopes = row["scopes"] if isinstance(row["scopes"], list) else []
    if grant_type == "refresh_token" or grant_type == "authorization_code":
        allowed = row["grantTypes"] if isinstance(row["grantTypes"], list) and row["grantTypes"] else ["authorization_code"]
        if grant_type == "refresh_token" and "authorization_code" in allowed:
            pass
        elif grant_type not in allowed:
            raise OAuthError("unauthorized_client", f"client is not authorized to use grant type {grant_type}", 400)
    return {
        "clientId": row["clientId"],
        "name": row["name"],
        "scopes": [item for item in scopes if isinstance(item, str)],
        "tokenEndpointAuthMethod": row["tokenEndpointAuthMethod"],
        "redirectUris": row["redirectUris"] if isinstance(row["redirectUris"], list) else [],
    }


def validate_client_scopes(client: dict[str, Any], scopes: list[str] | None) -> None:
    if not scopes:
        return
    allowed = client.get("scopes")
    if allowed is None:
        return
    allowed_set = set(allowed)
    for scope in scopes:
        if scope not in allowed_set:
            raise OAuthError("invalid_scope", f"client does not allow scope {scope}", 400)
