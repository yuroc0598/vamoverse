from __future__ import annotations

import re
from datetime import datetime
from typing import Any
from urllib.parse import parse_qsl, urlsplit, urlunsplit

from app.core import clock, settings
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import clients, config, signed_query
from app.domains.connector.mcp.oauth import codes as oauth_codes
from app.domains.connector.mcp.oauth import hosts as oauth_hosts
from app.domains.connector.mcp.oauth import users as oauth_users
from app.domains.connector.mcp.oauth.authorize_validate import (
    acr_satisfied,
    js_number,
    requested_userinfo_claims,
    supported_claims,
    valid_oidc_claims,
    validate_query,
)
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.repo import oauth as repo

INSECURE_REDIRECT = "Redirect URI must use HTTPS (HTTP allowed only for loopback hosts)"


def _urlencode(pairs: list[tuple[str, str]]) -> str:
    return "&".join(f"{signed_query.encode_component(key)}={signed_query.encode_component(value)}" for key, value in pairs)


def _error_url(base: str, error: str, description: str, state: str | None, fragment: bool = False) -> str:
    params = [("error", error), ("error_description", description)]
    if state:
        params.append(("state", state))
    params.append(("iss", config.oauth_issuer()))
    parts = urlsplit(base)
    if fragment:
        return f"{parts.scheme}://{parts.netloc}{parts.path}#{_urlencode(params)}"
    merged = dict(parse_qsl(parts.query, keep_blank_values=True))
    merged.update(params)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, _urlencode(list(merged.items())), parts.fragment))


def error_page(error: str, description: str) -> str:
    return f"{config.oauth_issuer()}/error?{_urlencode([('error', error), ('error_description', description)])}"


def _transport_allowed(uri: str, web_client: bool) -> bool:
    try:
        url = urlsplit(uri)
    except ValueError:
        return False
    if url.scheme != "http":
        return True
    return bool(not web_client and _loopback(url.netloc.split("@")[-1].split(":")[0]))


def _loopback(host: str) -> bool:
    return oauth_hosts.is_loopback_host(host)


def _strip_port(uri: str) -> str | None:
    try:
        parsed = urlsplit(uri)
    except ValueError:
        return None
    loopback = _loopback(parsed.hostname or "")
    if parsed.scheme != "http" or not loopback:
        return None
    at = uri.find("://")
    if at < 0:
        return None
    start = at + 3
    end = len(uri)
    for i, char in enumerate(uri[start:], start):
        if char in "/?#":
            end = i
            break
    authority = uri[start:end]
    if authority.startswith("["):
        close = authority.find("]")
        if close < 0:
            return None
        host = authority[: close + 1]
        rest = authority[close + 1 :]
        if rest.startswith(":"):
            port = rest[1:].split("/")[0].split("?")[0]
            if not re.fullmatch(r"\d*", port or ""):
                return None
            return uri[:start] + host + uri[end:]
        return uri[:start] + authority + uri[end:]
    if ":" in authority:
        host, _, port = authority.partition(":")
        if not re.fullmatch(r"\d*", port or ""):
            return None
        return uri[:start] + host + uri[end:]
    return None


def _registered_match(registered: list[str], requested: str, web_client: bool) -> bool:
    if "#" in requested:
        return False
    try:
        parsed = urlsplit(requested)
        if not parsed.scheme or parsed.username or parsed.password:
            return False
    except ValueError:
        return False
    if requested in registered:
        return True
    if web_client:
        return False
    stripped = _strip_port(requested)
    return stripped is not None and stripped in [_strip_port(item) for item in registered]


async def _client_row(db: Db, client_id: str) -> dict[str, Any] | None:
    row = await maybe_one(db, repo.OAUTH_CLIENT_GET, [client_id])
    if row is None:
        return None
    return {
        "clientId": row["clientId"],
        "name": row["name"],
        "scopes": row["scopes"] if isinstance(row["scopes"], list) else [],
        "redirectUris": row["redirectUris"] if isinstance(row["redirectUris"], list) else [],
        "disabled": row["disabled"],
        "tokenEndpointAuthMethod": row["tokenEndpointAuthMethod"],
        "applicationType": row["applicationType"],
        "grantTypes": row["grantTypes"] if isinstance(row["grantTypes"], list) else [],
    }


async def resolve_resource_policy(db: Db, resources: list[str] | None, client_id: str, scopes: list[str]) -> list[str]:
    if not resources:
        return list(scopes)
    await clients.ensure_resource(db)
    effective = list(scopes)
    links = await db.query(repo.OAUTH_CLIENT_RESOURCES, [client_id])
    linked = {item["resourceId"] for item in links}
    unlinked: list[str] = []
    checked: list[dict[str, Any]] = []
    for identifier in dict.fromkeys(resources):
        userinfo_id = f"{settings.app_url()}/oauth2/userinfo"
        if identifier == userinfo_id:
            continue
        row = await maybe_one(db, repo.OAUTH_RESOURCE_GET, [identifier])
        if row is None:
            raise OAuthError("invalid_target", f"requested resource {identifier} is not configured", 400)
        if row.get("disabled"):
            raise OAuthError("invalid_target", f"requested resource {identifier} is disabled", 400)
        checked.append(row)
        if identifier not in linked:
            unlinked.append(identifier)
    if unlinked:
        raise OAuthError("invalid_target", f"client {client_id} is not linked to resource(s) {', '.join(unlinked)}", 400)
    for row in checked:
        allowed = row.get("allowedScopes")
        if allowed is None:
            continue
        intersection = [item for item in effective if item in set(allowed)]
        if not intersection:
            raise OAuthError("invalid_scope", f"none of the requested scopes are allowed for resource {row.get('identifier')}", 400)
        effective = intersection
    return effective


def _derive_mode(query: dict[str, str]) -> bool:
    mode = query.get("response_mode")
    if mode == "fragment":
        return True
    if mode == "query":
        return False
    response_type = query.get("response_type") or ""
    return bool(re.search(r"\b(token|id_token)\b", response_type))


async def _trusted_redirect(db: Db, query: dict[str, str], error: str, description: str) -> str:
    client_id = query.get("client_id")
    redirect_uri = query.get("redirect_uri")
    if isinstance(client_id, str) and client_id and isinstance(redirect_uri, str) and redirect_uri:
        row = await _client_row(db, client_id)
        if row is not None and not row["disabled"]:
            web_client = row["applicationType"] == "web"
            if _transport_allowed(redirect_uri, web_client) and _registered_match(row["redirectUris"], redirect_uri, web_client):
                try:
                    parsed = urlsplit(redirect_uri)
                    if parsed.username or parsed.password or "#" in redirect_uri:
                        raise ValueError("unsafe")
                except ValueError:
                    return error_page(error, description)
                return _error_url(redirect_uri, error, description, query.get("state"), _derive_mode(query))
    return error_page(error, description)


def _client_error(redirect_uri: str, query: dict[str, str], error: str, description: str) -> str:
    return _error_url(redirect_uri, error, description, query.get("state"))


def _signed_pairs(pairs: list[tuple[str, str]], extra: dict[str, str]) -> list[tuple[str, str]]:
    kept = [(key, extra.get(key, value)) for key, value in pairs if key not in ("sig", "ba_pl", "ba_param")]
    seen = {key for key, _ in kept}
    for key, value in extra.items():
        if key not in seen:
            kept.append((key, value))
    order = {key: index for index, key in enumerate(oauth_codes.AUTHORIZE_FIELD_ORDER)}
    return sorted(kept, key=lambda item: order.get(item[0], len(order)))


async def _login_redirect(pairs: list[tuple[str, str]], extra: dict[str, str]) -> str:
    return f"/api/oauth/login?{signed_query.sign_oauth_query(_signed_pairs(pairs, extra))}"


async def _consent_redirect(pairs: list[tuple[str, str]], extra: dict[str, str]) -> str:
    return f"{config.OAUTH_CONSENT_PATH}?{signed_query.sign_oauth_query(_signed_pairs(pairs, extra))}"


async def _load_client(db: Db, pairs: list[tuple[str, str]]) -> str | tuple[dict[str, str], dict[str, list[str]], dict[str, Any], str]:
    multi: dict[str, list[str]] = {}
    for key, value in pairs:
        multi.setdefault(key, []).append(value)
    query: dict[str, str] = {}
    for key, values in multi.items():
        if len(values) == 1:
            query[key] = values[0]
    if query.get("request") is not None and query.get("request_uri") is not None:
        return await _trusted_redirect(db, query, "invalid_request", "request and request_uri cannot be used together")
    if query.get("request") is not None:
        return await _trusted_redirect(db, query, "request_not_supported", "request object not supported")
    if query.get("request_uri") is not None:
        if not query.get("client_id"):
            return await _trusted_redirect(db, query, "invalid_request", "client_id is required")
        return await _trusted_redirect(db, query, "request_uri_not_supported", "request_uri not supported")
    failed = validate_query(multi)
    if failed is not None:
        return await _trusted_redirect(db, query, failed[0], failed[1])
    if not query.get("response_type"):
        return await _trusted_redirect(db, query, "invalid_request", "response_type is required")
    if "select_account" in (query.get("prompt") or "").split(" "):
        return error_page("unsupported_prompt_select_account", "unsupported prompt type")
    client = await _client_row(db, query["client_id"])
    if client is None:
        return error_page("invalid_client", "client not found")
    if client["disabled"]:
        return error_page("client_disabled", "client is disabled")
    grants = client["grantTypes"] or ["authorization_code"]
    if "authorization_code" not in grants:
        return error_page("unauthorized_client", "client is not authorized to use the authorization_code grant")
    redirect_uri = query.get("redirect_uri")
    web_client = client["applicationType"] == "web"
    if redirect_uri is None or not _transport_allowed(redirect_uri, web_client):
        if redirect_uri is not None and not _transport_allowed(redirect_uri, web_client):
            return error_page("invalid_request", INSECURE_REDIRECT)
        return error_page("invalid_redirect", "invalid redirect uri")
    if not _registered_match(client["redirectUris"], redirect_uri, web_client):
        return error_page("invalid_redirect", "invalid redirect uri")
    return query, multi, client, redirect_uri


async def _scopes_claims_resources(
    db: Db, query: dict[str, str], multi: dict[str, list[str]], client: dict[str, Any], redirect_uri: str
) -> str | tuple[list[str], list[str]]:
    scope_text = query.get("scope")
    allowed = set(client["scopes"]) if client["scopes"] is not None else set(clients.DEFAULT_SCOPES)
    if scope_text is not None:
        requested = [item for item in scope_text.split(" ") if item]
        bad = [item for item in requested if item not in allowed]
        if bad:
            return _client_error(redirect_uri, query, "invalid_scope", f"The following scopes are invalid: {', '.join(bad)}")
        scopes = requested
    else:
        scopes = list(client["scopes"]) if client["scopes"] is not None else list(clients.DEFAULT_SCOPES)
        query["scope"] = " ".join(scopes)
    if query.get("claims") is not None and "openid" not in scopes:
        return _client_error(redirect_uri, query, "invalid_request", "openid scope must be requested when using the claims parameter")
    if "openid" in scopes and not valid_oidc_claims(query.get("claims")):
        return _client_error(redirect_uri, query, "invalid_request", "claims must be a valid Claims request object")
    if "openid" in scopes and not acr_satisfied(query.get("claims")):
        return _client_error(redirect_uri, query, "access_denied", "essential acr requirement cannot be met")
    claims = requested_userinfo_claims(query.get("claims"), supported_claims()) if "openid" in scopes else []
    resources = multi.get("resource")
    try:
        await resolve_resource_policy(db, resources, client["clientId"], scopes)
    except OAuthError as failure:
        return _client_error(redirect_uri, query, failure.error, failure.description)
    pkce_message = clients_pkce_required(client, scopes, query.get("nonce"))
    if pkce_message is not None and (not query.get("code_challenge") or not query.get("code_challenge_method")):
        return _client_error(redirect_uri, query, "invalid_request", pkce_message)
    if query.get("code_challenge") or query.get("code_challenge_method"):
        if not query.get("code_challenge") or not query.get("code_challenge_method"):
            return _client_error(redirect_uri, query, "invalid_request", "code_challenge and code_challenge_method must both be provided")
        if query["code_challenge_method"] != "S256":
            return _client_error(redirect_uri, query, "invalid_request", "invalid code_challenge method, only S256 is supported")
    return scopes, claims


async def authorize(db: Db, pairs: list[tuple[str, str]], cookie: str) -> str:
    await oauth_users.ensure_resource_seed()
    loaded = await _load_client(db, pairs)
    if isinstance(loaded, str):
        return loaded
    query, multi, client, redirect_uri = loaded
    checked = await _scopes_claims_resources(db, query, multi, client, redirect_uri)
    if isinstance(checked, str):
        return checked
    scopes, claims = checked
    resources = multi.get("resource")
    max_age = query.get("max_age")
    max_age_seconds: int | None = None
    if max_age is not None:
        max_age_seconds = int(js_number(max_age.strip()) or 0)
        query["max_age"] = str(max_age_seconds)
    session = await oauth_users.read_login_session(db, cookie)
    fresh = True
    if max_age_seconds is not None and session is not None and session.get("createdAt") is not None:
        created = session.get("createdAt")
        fresh = isinstance(created, datetime) and (clock.now() - created).total_seconds() <= max_age_seconds
    prompts = set((query.get("prompt") or "").split(" ")) if query.get("prompt") else set()
    prompts.discard("")
    if session is None or (max_age_seconds is not None and not fresh) or "login" in prompts or "create" in prompts:
        if "none" in prompts:
            return _client_error(redirect_uri, query, "login_required", "authentication required")
        return await _login_redirect(pairs, query)
    extra = dict(query)
    if max_age_seconds is not None:
        extra.pop("max_age", None)
    if "consent" in prompts:
        return await _consent_redirect(pairs, extra)
    session_user = session.get("userId")
    consent = await _find_consent(db, client["clientId"], session_user if isinstance(session_user, str) else "")
    if consent is not None:
        consent_scopes = consent["scopes"] if isinstance(consent.get("scopes"), list) else []
        consent_claims = consent["requestedUserInfoClaims"] if isinstance(consent.get("requestedUserInfoClaims"), list) else []
        consent_resources = consent["resources"] if isinstance(consent.get("resources"), list) else []
        requested_resources = list(dict.fromkeys(resources or []))
        if (
            all(item in consent_scopes for item in scopes)
            and all(item in consent_claims for item in claims)
            and all(item in consent_resources for item in requested_resources)
        ):
            return await oauth_codes.issue_code_for_session(db, pairs, extra, session, requested_resources)
    return await _consent_redirect(pairs, extra)


async def _find_consent(db: Db, client_id: str, user_id: str) -> dict[str, Any] | None:
    rows = await db.query(repo.CONSENT_GET, [client_id, user_id])
    for row in rows:
        reference = row.get("referenceId")
        if reference is None or reference == "":
            return dict(row)
    return None


def clients_pkce_required(client: dict[str, Any], scopes: list[str], nonce: str | None) -> str | None:
    if client.get("tokenEndpointAuthMethod") == "none":
        return "pkce is required for public clients"
    has_nonce = isinstance(nonce, str) and len(nonce) > 0
    if "offline_access" in scopes and not ("openid" in scopes and has_nonce):
        return "pkce or OIDC nonce is required when requesting offline_access scope"
    if client.get("requirePKCE", True):
        return "pkce is required for this client"
    return None
