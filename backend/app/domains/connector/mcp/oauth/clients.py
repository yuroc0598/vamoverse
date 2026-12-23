from __future__ import annotations

import secrets
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from app.core import clock, settings
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import config, sealed
from app.domains.connector.mcp.oauth import hosts as oauth_hosts
from app.domains.connector.mcp.oauth.instance import OAuthError, rate_limit_failure, rate_limited
from app.domains.connector.mcp.oauth.register_validate import (
    infer_application_type,
    validate_client_redirect_uri,
    validate_jwks_content,
    validate_jwks_uri,
    validate_registration_body,
)
from app.domains.connector.mcp.repo import oauth as repo

DEFAULT_SCOPES = ["read", "write", "offline_access"]

SUPPORTED_METHODS = ("none", "client_secret_basic", "client_secret_post", "private_key_jwt")
SUPPORTED_GRANTS = ("authorization_code", "refresh_token")

_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _random(length: int) -> str:
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def _random_letters(length: int) -> str:
    return "".join(secrets.choice(_LETTERS) for _ in range(length))


async def ensure_resource(db: Db) -> str:
    identifier = config.mcp_resource_url()
    row = await maybe_one(db, repo.OAUTH_RESOURCE_MCP, [identifier])
    if row is None:
        await db.query(repo.OAUTH_RESOURCE_SEED, [_random(32), identifier, identifier])
    return identifier


def encrypt_client_secret(secret: str) -> str:
    return sealed.seal(settings.secret("AUTH_SECRET"), secret.encode("utf-8")).hex()


def decrypt_client_secret(stored: str) -> str:
    return sealed.unseal(settings.secret("AUTH_SECRET"), bytes.fromhex(stored)).decode("utf-8")


def _origin_of(uri: str) -> str | None:
    try:
        parts = urlsplit(uri)
    except ValueError:
        return None
    if not parts.scheme or not parts.hostname:
        return None
    host = parts.hostname.lower()
    port = parts.port
    default = (parts.scheme.lower() == "https" and port == 443) or (parts.scheme.lower() == "http" and port == 80)
    suffix = "" if port is None or default else f":{port}"
    return f"{parts.scheme.lower()}://{host}{suffix}"


def _registration_grants(body: dict[str, Any]) -> list[str]:
    grant_types = body.get("grant_types")
    if isinstance(grant_types, list) and grant_types:
        mutual = [item.strip() for item in grant_types if isinstance(item, str)]
        mutual = [item for item in mutual if item in SUPPORTED_GRANTS]
        if not mutual:
            raise OAuthError("invalid_client_metadata", f"no mutually supported grant_type among {', '.join(str(item) for item in grant_types)}", 400)
        return mutual
    if grant_types is None:
        return ["authorization_code"]
    if grant_types == []:
        raise OAuthError("invalid_client_metadata", "grant_types must contain at least one grant type", 400)
    return list(grant_types) if isinstance(grant_types, list) else ["authorization_code"]


def _registration_method(body: dict[str, Any]) -> str:
    method = body.get("token_endpoint_auth_method")
    method = method.strip() if isinstance(method, str) and method.strip() else "client_secret_basic"
    if method not in SUPPORTED_METHODS:
        raise OAuthError("invalid_client_metadata", f"unsupported token_endpoint_auth_method {method}", 400)
    return method


def _checked_redirects(body: dict[str, Any], grant_types: list[str]) -> tuple[list[Any], str]:
    redirect_uris = body.get("redirect_uris") or []
    if "authorization_code" in grant_types and not redirect_uris:
        raise OAuthError("invalid_redirect_uri", "Redirect URIs are required for authorization_code and implicit grant types", 400)
    application_type = body.get("application_type")
    if application_type is None:
        application_type = infer_application_type([str(item) for item in redirect_uris])
    for uri in redirect_uris:
        validate_client_redirect_uri(str(uri), application_type)
    for uri in body.get("post_logout_redirect_uris") or []:
        _validate_post_logout_uri(str(uri))
    return redirect_uris, application_type


def _checked_response_types(body: dict[str, Any], grant_types: list[str]) -> list[str] | None:
    response_types = body.get("response_types")
    if response_types is None:
        response_types = ["code"] if "authorization_code" in grant_types else None
    if "authorization_code" in grant_types and (not response_types or "code" not in response_types):
        raise OAuthError("invalid_client_metadata", "When 'authorization_code' grant type is used, 'code' response type must be included", 400)
    if "authorization_code" not in grant_types and response_types and "code" in response_types:
        raise OAuthError("invalid_client_metadata", "When 'code' response type is used, 'authorization_code' grant type must be included", 400)
    return response_types


def _checked_jwks(body: dict[str, Any], method: str) -> tuple[dict[str, Any] | None, str | None]:
    jwks = body.get("jwks")
    if isinstance(jwks, dict):
        message = validate_jwks_content(jwks)
        if message is not None:
            raise OAuthError("invalid_client_metadata", message, 400)
        jwks = {"keys": jwks["keys"]}
    jwks_uri = body.get("jwks_uri")
    if jwks is not None and jwks_uri is not None:
        raise OAuthError("invalid_client_metadata", "jwks and jwks_uri are mutually exclusive", 400)
    if isinstance(jwks_uri, str):
        message = validate_jwks_uri(jwks_uri)
        if message is not None:
            raise OAuthError("invalid_client_metadata", message, 400)
        if _origin_of(jwks_uri) != oauth_hosts.app_origin():
            raise OAuthError(
                "invalid_client_metadata",
                "jwks_uri must belong to a trusted origin or the Client ID Metadata Document origin",
                400,
            )
    if method == "private_key_jwt" and jwks is None and jwks_uri is None:
        raise OAuthError("invalid_client_metadata", "private_key_jwt requires either jwks or jwks_uri", 400)
    return jwks, jwks_uri if isinstance(jwks_uri, str) else None


async def register_client(db: Db, body: Any, ip: str) -> tuple[int, dict[str, Any]]:
    if rate_limited("oauth2/register", ip, config.DCR_REGISTER_WINDOW_SECONDS, config.DCR_REGISTER_MAX):
        raise rate_limit_failure("oauth2/register", ip, config.DCR_REGISTER_WINDOW_SECONDS)
    if not isinstance(body, dict):
        failed = validate_registration_body(body)
        assert failed is not None
        raise OAuthError(failed[0], failed[1], 400, error_first=True)
    failed = validate_registration_body(body)
    if failed is not None:
        raise OAuthError(failed[0], failed[1], 400, error_first=True)
    grant_types = _registration_grants(body)
    method = _registration_method(body)
    redirect_uris, application_type = _checked_redirects(body, grant_types)
    response_types = _checked_response_types(body, grant_types)
    if body.get("subject_type") == "pairwise":
        raise OAuthError("invalid_client_metadata", "pairwise subject_type requires server pairwiseSecret configuration", 400)
    if isinstance(body.get("scope"), str):
        allowed = set(DEFAULT_SCOPES)
        bad = [item for item in body["scope"].split(" ") if item and item not in allowed]
        if bad:
            raise OAuthError("invalid_scope", f"cannot request scope {bad[0]}", 400)
    jwks, jwks_uri = _checked_jwks(body, method)
    if body.get("backchannel_logout_uri") is not None:
        raise OAuthError("invalid_client_metadata", "backchannel_logout_uri requires the jwt plugin (disableJwtPlugin must be false)", 400)
    requested_resources = await _checked_resources(body)
    reg = ClientRegistration(body, grant_types, method, redirect_uris, application_type, response_types, jwks, jwks_uri)
    client_id, secret, resources, iat = await _stored_client(db, reg, requested_resources)
    return 201, _registration_response(reg, client_id, secret, resources, iat)


async def _checked_resources(body: dict[str, Any]) -> list[str]:
    requested_resources = [item for item in (body.get("resources") or []) if isinstance(item, str) and item]
    allowed_resources = {config.mcp_resource_url()}
    for identifier in requested_resources:
        if identifier not in allowed_resources:
            raise OAuthError("invalid_target", f"requested resource {identifier} is not allowed for client registration", 400)
    return requested_resources


@dataclass
class ClientRegistration:
    body: dict[str, Any]
    grant_types: list[str]
    method: str
    redirect_uris: list[Any]
    application_type: str
    response_types: list[str] | None
    jwks: dict[str, Any] | None
    jwks_uri: str | None


async def _stored_client(db: Db, reg: ClientRegistration, requested_resources: list[str]) -> tuple[str, str | None, list[str], int]:
    body, grant_types, method = reg.body, reg.grant_types, reg.method
    redirect_uris, application_type = reg.redirect_uris, reg.application_type
    response_types, jwks, jwks_uri = reg.response_types, reg.jwks, reg.jwks_uri
    await ensure_resource(db)
    client_id = _random_letters(32)
    secret = None
    stored_secret = None
    if method in ("client_secret_basic", "client_secret_post"):
        secret = _random_letters(32)
        stored_secret = encrypt_client_secret(secret)
    iat = int(clock.now().timestamp())
    await db.query(
        repo.OAUTH_CLIENT_INSERT,
        [
            _random(32),
            client_id,
            stored_secret,
            body.get("client_name"),
            body.get("client_uri"),
            body.get("logo_uri"),
            codec.text(body["contacts"]) if isinstance(body.get("contacts"), list) else None,
            body.get("tos_uri"),
            body.get("policy_uri"),
            body.get("software_id"),
            body.get("software_version"),
            body.get("software_statement"),
            codec.text(DEFAULT_SCOPES),
            codec.text([str(item) for item in redirect_uris]),
            codec.text(body["post_logout_redirect_uris"]) if isinstance(body.get("post_logout_redirect_uris"), list) else None,
            codec.text(jwks) if isinstance(jwks, dict) else None,
            jwks_uri if isinstance(jwks_uri, str) else None,
            method,
            application_type,
            codec.text(grant_types),
            codec.text(response_types) if response_types is not None else None,
            body.get("subject_type"),
            body.get("dpop_bound_access_tokens") if isinstance(body.get("dpop_bound_access_tokens"), bool) else False,
        ],
    )
    resources = list(dict.fromkeys([config.mcp_resource_url(), *requested_resources]))
    for identifier in resources:
        await db.query(repo.OAUTH_CLIENT_RESOURCE_LINK, [_random(32), client_id, identifier])
    return client_id, secret, resources, iat


def _registration_response(reg: ClientRegistration, client_id: str, secret: str | None, resources: list[str], iat: int) -> dict[str, Any]:
    body, grant_types, method = reg.body, reg.grant_types, reg.method
    redirect_uris, application_type = reg.redirect_uris, reg.application_type
    response_types, jwks, jwks_uri = reg.response_types, reg.jwks, reg.jwks_uri
    response: dict[str, Any] = {"client_id": client_id}
    if secret is not None:
        response["client_secret"] = secret
        response["client_secret_expires_at"] = 0
    response["scope"] = " ".join(DEFAULT_SCOPES)
    response["client_id_issued_at"] = iat
    if body.get("client_name") is not None:
        response["client_name"] = body["client_name"]
    if body.get("client_uri") is not None:
        response["client_uri"] = body["client_uri"]
    if body.get("logo_uri") is not None:
        response["logo_uri"] = body["logo_uri"]
    if body.get("contacts") is not None:
        response["contacts"] = body["contacts"]
    if body.get("tos_uri") is not None:
        response["tos_uri"] = body["tos_uri"]
    if body.get("policy_uri") is not None:
        response["policy_uri"] = body["policy_uri"]
    if isinstance(jwks, dict):
        response["jwks"] = jwks
    if isinstance(jwks_uri, str):
        response["jwks_uri"] = jwks_uri
    if body.get("software_id") is not None:
        response["software_id"] = body["software_id"]
    if body.get("software_version") is not None:
        response["software_version"] = body["software_version"]
    if body.get("software_statement") is not None:
        response["software_statement"] = body["software_statement"]
    response["redirect_uris"] = [str(item) for item in redirect_uris]
    if isinstance(body.get("post_logout_redirect_uris"), list):
        response["post_logout_redirect_uris"] = body["post_logout_redirect_uris"]
    response["token_endpoint_auth_method"] = method
    response["grant_types"] = grant_types
    if response_types is not None:
        response["response_types"] = response_types
    response["application_type"] = application_type
    response["disabled"] = False
    response["dpop_bound_access_tokens"] = body.get("dpop_bound_access_tokens") if isinstance(body.get("dpop_bound_access_tokens"), bool) else False
    if body.get("subject_type") is not None:
        response["subject_type"] = body["subject_type"]
    response["resources"] = resources
    return response


def _validate_post_logout_uri(uri: str) -> None:
    try:
        url = urlsplit(uri)
        if not url.scheme:
            raise ValueError("no scheme")
    except ValueError:
        raise OAuthError("invalid_redirect_uri", f"post-logout redirect URI must be an absolute URI without credentials: {uri}") from None
    if url.username or url.password:
        raise OAuthError("invalid_redirect_uri", f"post-logout redirect URI must be an absolute URI without credentials: {uri}")
    if not _transport_allowed_post_logout(uri):
        raise OAuthError("invalid_redirect_uri", f"{INSECURE_POST_LOGOUT}: {uri}")


INSECURE_POST_LOGOUT = "Redirect URI must use HTTPS (HTTP allowed only for loopback hosts)"


def _transport_allowed_post_logout(uri: str) -> bool:
    try:
        url = urlsplit(uri)
    except ValueError:
        return False
    if url.scheme != "http":
        return True
    return oauth_hosts.is_loopback_host(url.netloc.split("@")[-1])
