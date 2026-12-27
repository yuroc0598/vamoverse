import secrets
from collections.abc import Mapping
from contextlib import suppress
from datetime import datetime, timedelta
from typing import Any, Literal

import httpx
from authlib.common.errors import OAuthError
from authlib.integrations.httpx_client import AsyncOAuth2Client
from cryptography.fernet import InvalidToken

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.calendar_sync.repo import connections as repo
from app.domains.calendar_sync.service import config, providers, tokens
from app.domains.calendar_sync.types import AuthorizationAnswer, Provider


def oauth_client(provider: Provider) -> AsyncOAuth2Client:
    return AsyncOAuth2Client(
        config.client_id(provider),
        config.client_secret(provider),
        scope=" ".join(config.scopes(provider)),
        redirect_uri=config.redirect_uri(provider),
        code_challenge_method="S256",
        timeout=10.0,
    )


def _expires_at(token: Mapping[str, Any]) -> datetime | None:
    try:
        seconds = int(token.get("expires_in", 0))
    except (TypeError, ValueError):
        return None
    return clock.now() + timedelta(seconds=seconds) if seconds > 0 else None


async def start_authorization(db: Db, user_id: str, provider: Provider, client: Literal["web", "ios"]) -> AuthorizationAnswer:
    config.require_available(provider)
    verifier, state = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    expires = clock.now() + timedelta(minutes=10)
    await db.query(repo.INSERT_STATE, [state, user_id, provider, client, verifier, expires])
    extra = {"access_type": "offline", "prompt": "consent"} if provider == "google" else {}
    async with oauth_client(provider) as oauth:
        url, _ = oauth.create_authorization_url(config.endpoints(provider)["authorize"], state=state, code_verifier=verifier, **extra)
    return {"authorizeUrl": url, "expiresAt": expires}


async def exchange_code(provider: Provider, code: str, verifier: str) -> dict[str, Any]:
    async with oauth_client(provider) as oauth:
        token = await oauth.fetch_token(config.endpoints(provider)["token"], code=code, code_verifier=verifier, redirect_uri=config.redirect_uri(provider))
    return dict(token)


async def refresh_grant(provider: Provider, refresh: str) -> dict[str, Any]:
    async with oauth_client(provider) as oauth:
        token = await oauth.fetch_token(config.endpoints(provider)["token"], grant_type="refresh_token", refresh_token=refresh)
    return dict(token)


async def revoke_token(provider: Provider, token: str | None) -> None:
    revoke_url = config.endpoints(provider)["revoke"]
    if revoke_url is None or not token:
        return
    with suppress(httpx.HTTPError):
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.post(revoke_url, data={"token": token})


async def revoke_saved(provider: Provider, access: str | None, refresh: str | None) -> None:
    if not access and not refresh:
        return
    try:
        token = tokens.decrypt_token(refresh) if refresh else tokens.decrypt_token(access or "")
    except InvalidToken:
        return
    await revoke_token(provider, token)


def _scopes_ok(provider: Provider, token: Mapping[str, Any]) -> bool:
    granted = token.get("scope")
    if granted is None:
        return True
    have = set(granted.split()) if isinstance(granted, str) else set()
    return set(config.scopes(provider)) <= have


def _target(client: str, provider: Provider, params: str) -> str:
    base = f"vamoverse://settings/calendar/{provider}" if client == "ios" else f"{config.redirect_base()}/settings/calendar/{provider}"
    return f"{base}?{params}"


async def handle_callback(db: Db, provider: Provider, query: Mapping[str, str]) -> str:
    state_value = query.get("state", "")
    found = await maybe_one(db, repo.SELECT_STATE, [state_value]) if state_value else None
    if found is not None and found["provider"] != provider:
        found = None
    client = found["client"] if found else "web"
    if query.get("error"):
        if found is not None:
            await db.query(repo.DELETE_STATE, [state_value])
        return _target(client, provider, "problem=denied")
    code = query.get("code", "")
    if found is None or not code or found["expiresAt"] < clock.now():
        if found is not None:
            await db.query(repo.DELETE_STATE, [state_value])
        return _target(client, provider, "problem=expired")
    try:
        token = await exchange_code(provider, code, found["codeVerifier"])
    except (OAuthError, httpx.HTTPError):
        await db.query(repo.DELETE_STATE, [state_value])
        return _target(client, provider, "problem=failed")
    await db.query(repo.DELETE_STATE, [state_value])
    if not token.get("access_token"):
        return _target(client, provider, "problem=failed")
    if not _scopes_ok(provider, token):
        with suppress(Exception):
            await revoke_token(provider, token["access_token"])
        return _target(client, provider, "problem=scope")
    renewed = token.get("refresh_token")
    await db.query(
        repo.UPSERT_TOKENS,
        [found["userId"], provider, tokens.encrypt_token(token["access_token"]), tokens.encrypt_token(renewed) if renewed else None, _expires_at(token)],
    )
    ticket = secrets.token_urlsafe(32)
    await db.query(repo.INSERT_GRANT, [ticket, found["userId"], provider, clock.now() + timedelta(minutes=10)])
    return _target(client, provider, f"grant={ticket}")


async def refresh_now(db: Db, user_id: str, provider: Provider) -> str | None:
    found = await maybe_one(db, repo.SELECT_TOKENS, [user_id, provider])
    if found is None or not found["refreshToken"]:
        return None
    try:
        refresh = tokens.decrypt_token(found["refreshToken"])
    except InvalidToken:
        return None
    try:
        token = await refresh_grant(provider, refresh)
    except OAuthError:
        return None
    except httpx.HTTPError:
        raise fail.unavailable("The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": 5}) from None
    if not token.get("access_token"):
        return None
    renewed = token.get("refresh_token")
    await db.query(
        repo.UPSERT_TOKENS,
        [user_id, provider, tokens.encrypt_token(token["access_token"]), tokens.encrypt_token(renewed) if renewed else None, _expires_at(token)],
    )
    return token["access_token"]


async def fresh_access_token(db: Db, user_id: str, provider: Provider) -> str | None:
    found = await maybe_one(db, repo.SELECT_TOKENS, [user_id, provider])
    if found is None or not found["refreshToken"]:
        return None
    if found["accessToken"] and found["tokenExpiresAt"] and found["tokenExpiresAt"] > clock.now() + timedelta(seconds=60):
        with suppress(InvalidToken):
            return tokens.decrypt_token(found["accessToken"])
    return await refresh_now(db, user_id, provider)


async def call_provider(db: Db, user_id: str, provider: Provider, method: str, path: str, body: Any | None = None) -> Any:
    access = await fresh_access_token(db, user_id, provider)
    if access is None:
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    url = f"{config.endpoints(provider)['api']}/{path}"
    try:
        return await providers.request(method, url, access, body)
    except AppError as error:
        if error.code != "conflict" or error.reason != "needs_permission":
            raise
    access = await refresh_now(db, user_id, provider)
    if access is None:
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    try:
        return await providers.request(method, url, access, body)
    except AppError as error:
        if error.code == "conflict" and error.reason == "needs_permission":
            await db.query(repo.SET_STATE, [user_id, provider, "needs_permission"])
        raise
