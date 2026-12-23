from __future__ import annotations

import json
import math
import secrets
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qsl

from app.core import json as codec
from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.connector.mcp import audit
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import authorize as oauth_authorize
from app.domains.connector.mcp.oauth import authorize_validate as oauth_authorize_validate
from app.domains.connector.mcp.oauth import codes as oauth_codes
from app.domains.connector.mcp.oauth import config, signed_query
from app.domains.connector.mcp.oauth import grants as oauth_grants
from app.domains.connector.mcp.oauth import minor as oauth_minor
from app.domains.connector.mcp.oauth import users as oauth_users
from app.domains.connector.mcp.repo import oauth as repo

if TYPE_CHECKING:
    from app.domains.connector.types import ConsentDecision, OAuthClientView

CONSENT_FAILED = "Consent did not complete. Start again from your assistant app."

_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

_ENVELOPE_KEYS = frozenset({signed_query.SIGNATURE_PARAM, signed_query.EXPIRY_PARAM, signed_query.SIGNED_AT_PARAM, signed_query.CLEARED_PARAM})


def _signed_issued_at(raw_query: str) -> float | None:
    for key, value in parse_qsl(raw_query, keep_blank_values=True):
        if key != signed_query.SIGNED_AT_PARAM:
            continue
        try:
            issued = float(value)
        except ValueError:
            return None
        if not math.isfinite(issued) or issued <= 0:
            return None
        return issued
    return None


def _random(length: int) -> str:
    return "".join(secrets.choice(_ALNUM) for _ in range(length))


def _random_letters(length: int) -> str:
    return "".join(secrets.choice(_LETTERS) for _ in range(length))


def effective_scopes(decision: ConsentDecision, registered: Sequence[str]) -> list[str]:
    hint = config.normalize_scopes(dict(parse_qsl(decision.get("oauthQuery") or "")).get("scope"))
    if decision.get("scope") is not None:
        scopes = config.normalize_scopes(decision.get("scope"))
    elif decision.get("oauthQuery"):
        requested = dict(parse_qsl(decision.get("oauthQuery") or "")).get("scope")
        scopes = config.normalize_scopes(requested) if requested else list(registered)
    else:
        scopes = list(registered)
    return [item for item in scopes if item in registered and (not hint or item in hint)]


async def _login_user(db: Db, cookie: str) -> dict[str, Any] | None:
    row = await oauth_users.read_login_session(db, cookie)
    return dict(row) if row is not None else None


def _remove_prompt(value: str | None, token: str) -> str | None:
    if not isinstance(value, str):
        return None
    parts = value.split(" ")
    try:
        parts.pop(parts.index(token))
    except ValueError:
        return value
    return " ".join(parts) if parts else None


async def _write_consent(db: Db, client_id: str, user_id: str, scopes: list[str], resources: list[str] | None, claims: list[str]) -> None:
    existing = await maybe_one(db, repo.CONSENT_GET, [client_id, user_id])
    if existing is None:
        await db.query(
            repo.CONSENT_INSERT,
            [_random(32), client_id, user_id, codec.text(scopes), codec.text(resources) if resources is not None else None, codec.text(claims)],
        )
    else:
        await db.query(
            repo.CONSENT_UPDATE,
            [client_id, user_id, codec.text(scopes), codec.text(resources) if resources is not None else None, codec.text(claims)],
        )


async def _checked_client_for_consent(db: Db, user_id: str, decision: ConsentDecision) -> tuple[dict[str, Any], OAuthClientView]:
    scope_in = decision.get("scope")
    record: dict[str, Any] = {"clientId": decision["clientId"], "scope": scope_in if scope_in is not None else None}
    block = await oauth_minor.consent_block_for(db, user_id)
    if block["blocked"]:
        await audit.log_mcp_audit(
            db,
            grant_id=decision["clientId"],
            user_id=user_id,
            tool="oauth",
            command="consent.approve",
            input=record,
            status="denied",
            error_reason=block.get("reason"),
        )
        if block.get("reason") == "setup_required":
            raise fail.forbidden("Finish setting up your account before connecting an assistant.", {"reason": "setup_required"})
        raise fail.forbidden("Assistant access needs an adult account.", {"reason": mcp_auth.MINOR_CONSENT_REQUIRED})
    client = await oauth_grants.get_oauth_client(db, decision["clientId"])
    if client is None:
        raise fail.bad_request("Unknown assistant client.", {"reason": "invalid_client"})
    return record, client


async def _consent_stored(
    decision: ConsentDecision, scope_in: str | None
) -> tuple[list[tuple[str, str]], dict[str, list[str]], dict[str, Any], dict[str, Any], list[str], list[str], float | None]:
    raw_query = decision.get("oauthQuery") or ""
    if not raw_query:
        raise fail.bad_request("missing oauth query", {"reason": "invalid_request"})
    parsed = signed_query.verify_oauth_query(raw_query)
    if parsed is None:
        raise fail.bad_request(CONSENT_FAILED, {"reason": "consent_failed"})
    issued_at = _signed_issued_at(raw_query)
    pairs = [(key, value) for key, value in parse_qsl(raw_query, keep_blank_values=True) if key not in _ENVELOPE_KEYS]
    multi: dict[str, list[str]] = {}
    for key, value in pairs:
        multi.setdefault(key, []).append(value)
    flat = {key: values[0] if len(values) == 1 else values for key, values in multi.items()}
    if not isinstance(flat.get("client_id"), str) or not flat["client_id"]:
        raise fail.bad_request("client_id is required", {"reason": "invalid_client"})
    original_scopes = text.split_words(str(flat.get("scope") or ""))
    if scope_in is not None:
        requested = text.split_words(scope_in)
        if not all(item in original_scopes for item in requested):
            raise fail.bad_request("Scope not originally requested", {"reason": "invalid_request"})
    stored: dict[str, Any] = dict(flat)
    if scope_in is not None:
        stored["scope"] = " ".join(text.split_words(scope_in))
    supported = oauth_authorize_validate.supported_claims()
    original_claims = oauth_authorize_validate.requested_userinfo_claims(flat.get("claims"), supported)
    if decision.get("claims") is not None:
        accepted = oauth_authorize_validate.requested_userinfo_claims(decision.get("claims"), supported)
        if not all(item in original_claims for item in accepted):
            raise fail.bad_request("Claim not originally requested", {"reason": "invalid_request"})
    else:
        accepted = original_claims
    filtered = oauth_authorize_validate.filter_claims_request(flat.get("claims"), accepted)
    if filtered is not None:
        stored["claims"] = json.dumps(filtered, separators=(",", ":"))
    else:
        stored.pop("claims", None)
    return pairs, multi, flat, stored, original_scopes, accepted, issued_at


def _without_prompt(stored: dict[str, Any], token: str) -> None:
    cleaned = _remove_prompt(stored.get("prompt") if isinstance(stored.get("prompt"), str) else None, token)
    if cleaned is None:
        stored.pop("prompt", None)
    else:
        stored["prompt"] = cleaned


async def approve_assistant_consent(db: Db, user_id: str, decision: ConsentDecision, cookie: str) -> dict[str, Any]:
    scope_in = decision.get("scope")
    record, client = await _checked_client_for_consent(db, user_id, decision)
    pairs, multi, flat, stored, original_scopes, accepted, issued_at = await _consent_stored(decision, scope_in)
    session = await _login_user(db, cookie)
    prompts = {item for item in str(flat.get("prompt") or "").split(" ") if item in ("login", "consent", "create", "select_account", "none")}
    fresh_login = False
    if "login" in prompts and session is not None and session.get("createdAt") is not None:
        fresh_login = issued_at is not None and session["createdAt"].timestamp() * 1000 >= issued_at
    if session is None or ("login" in prompts and not fresh_login):
        return {"url": await oauth_authorize.authorize(db, pairs, cookie)}
    if "login" in prompts:
        _without_prompt(stored, "login")
        _without_prompt(stored, "consent")
        stored.pop("max_age", None)
    else:
        _without_prompt(stored, "consent")
    consent_scopes = text.split_words(scope_in) if scope_in is not None else original_scopes
    resources = multi.get("resource", [])
    await _write_consent(db, client["clientId"], user_id, consent_scopes, resources or None, accepted)
    url = await oauth_codes.issue_code_for_session(db, pairs, stored, session, resources)
    scopes = effective_scopes(decision, client["scopes"])
    await db.query(repo.ASSISTANT_GRANT_UPSERT, [user_id, client["clientId"], client["clientName"], scopes])
    await audit.log_mcp_audit(
        db,
        grant_id=client["clientId"],
        user_id=user_id,
        tool="oauth",
        command="consent.approve",
        input={**record, "scopes": scopes},
        status="ok",
    )
    return {"url": url}


async def deny_assistant_consent(db: Db, user_id: str, decision: ConsentDecision) -> dict[str, Any]:
    block = await oauth_minor.consent_block_for(db, user_id)
    raw_query = decision.get("oauthQuery") or ""
    if not raw_query:
        raise fail.bad_request("missing oauth query", {"reason": "invalid_request"})
    parsed = signed_query.verify_oauth_query(raw_query)
    if parsed is None:
        raise fail.bad_request(CONSENT_FAILED, {"reason": "consent_failed"})
    multi: dict[str, list[str]] = {}
    for key, value in parse_qsl(raw_query, keep_blank_values=True):
        multi.setdefault(key, []).append(value)
    flat = {key: values[0] if len(values) == 1 else values for key, values in multi.items()}
    raw_client = flat.get("client_id")
    query_client = raw_client if isinstance(raw_client, str) else None
    raw_redirect = flat.get("redirect_uri")
    redirect_uri = raw_redirect if isinstance(raw_redirect, str) else None
    url: str | None = None
    if query_client and redirect_uri:
        row = await maybe_one(db, repo.OAUTH_CLIENT_GET, [query_client])
        if row is not None and not row["disabled"]:
            web_client = row["applicationType"] == "web"
            registered = row["redirectUris"] if isinstance(row["redirectUris"], list) else []
            raw_state = flat.get("state")
            state = raw_state if isinstance(raw_state, str) else None
            if oauth_authorize._transport_allowed(redirect_uri, web_client) and oauth_authorize._registered_match(registered, redirect_uri, web_client):
                url = oauth_authorize._error_url(redirect_uri, "access_denied", "User denied access", state)
    if url is None:
        url = oauth_authorize.error_page("access_denied", "User denied access")
    await audit.log_mcp_audit(
        db,
        grant_id=decision["clientId"],
        user_id=user_id,
        tool="oauth",
        command="consent.deny",
        input={"clientId": decision["clientId"]},
        status="denied",
        error_reason=block.get("reason") if block["blocked"] else "user_denied",
    )
    return {"url": url}
