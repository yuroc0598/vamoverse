from __future__ import annotations

from urllib.parse import urlencode

import httpx
import pytest

from app.core import db, ids
from app.core.errors import AppError
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import users
from app.domains.connector.mcp.oauth.consent import approve_assistant_consent, deny_assistant_consent
from app.domains.connector.mcp.oauth.grants import list_assistant_grants
from app.domains.connector.mcp.oauth.revoke import revoke_all_assistant_grants, revoke_assistant_grant
from app.domains.connector.mcp.oauth.tokens import oauth_token_source, resolve_oauth_token
from tests import world
from tests.connector.assistant import SITE, _app_cookie, _client, _exchange, _ip, _login, _oauth_user, _pkce, _register, _tokens, config


async def _cookie(user_id: str) -> str:
    return users.oauth_session_cookie(await _login(user_id))


async def _consent_query(client: httpx.AsyncClient, client_id: str, cookie: str, scope: str = "read write offline_access") -> str:
    _verifier, challenge = _pkce()
    query = urlencode(
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": "https://client.example.com/callback",
            "scope": scope,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "resource": config.mcp_resource_url(),
        }
    )
    authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    return authorized.headers["location"].split("?", 1)[1]


async def _approve(client: httpx.AsyncClient, user_id: str, client_id: str, cookie: str, scope: str = "read write offline_access") -> str:
    oauth_query = await _consent_query(client, client_id, cookie, scope)
    result = await approve_assistant_consent(db.db, user_id, {"clientId": client_id, "oauthQuery": oauth_query}, cookie)
    return result["url"].split("code=")[1].split("&")[0]


async def test_consent_refuses_minor_and_audits_denial(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    made = await ensure_actor(db.db, {"id": ids.new_id("usr"), "email": "kid-setup@example.com", "name": "Kid Person"})
    await users.ensure_oauth_user(db.db, {"id": made["userId"], "email": "kid-setup@example.com", "name": "Kid Person"})
    cookie = await _cookie(made["userId"])
    with pytest.raises(AppError) as refused:
        await approve_assistant_consent(db.db, made["userId"], {"clientId": "claude", "oauthQuery": ""}, cookie)
    assert refused.value.details.get("reason") in ("setup_required", "minor_consent_required")
    rows = await db.db.query("SELECT status FROM assistant_audit_log WHERE user_id = $1", [made["userId"]])
    assert rows[0]["status"] == "denied"


async def test_consent_refuses_underage_birth_date(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    young = await _oauth_user(await world.player("Young Person"))
    await db.db.query("UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [young["userId"]])
    cookie = await _cookie(young["userId"])
    with pytest.raises(AppError) as refused:
        await approve_assistant_consent(db.db, young["userId"], {"clientId": "claude", "oauthQuery": ""}, cookie)
    assert refused.value.details.get("reason") == "minor_consent_required"


async def test_deny_writes_no_grant_and_audits(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = await _cookie(user["userId"])
        oauth_query = await _consent_query(client, client_id, cookie)
        denied = await deny_assistant_consent(db.db, user["userId"], {"clientId": client_id, "oauthQuery": oauth_query})
        assert denied["url"].startswith("https://client.example.com/callback")
        assert "access_denied" in denied["url"]
        rows = await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1", [user["userId"]])
        assert rows == []
        audit = await db.db.query("SELECT error_reason AS reason FROM assistant_audit_log WHERE user_id = $1", [user["userId"]])
        assert audit[0]["reason"] == "user_denied"


async def test_revoke_kills_access_and_refresh(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, user, "read write offline_access")
        assert await mcp_auth.verify_token(db.db, body["access_token"], oauth_token_source(db.db)) is not None
        assert (await revoke_assistant_grant(db.db, user["userId"], client_id))["revoked"] is True
        assert await resolve_oauth_token(db.db, body["access_token"]) is None
        assert await resolve_oauth_token(db.db, body["refresh_token"]) is None
        assert await mcp_auth.verify_token(db.db, body["access_token"], oauth_token_source(db.db)) is None
        retry = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": body["refresh_token"], "client_id": client_id, "resource": config.mcp_resource_url()}
        )
        assert retry.status_code == 400
        rows = await db.db.query("SELECT revoked_at AS revoked FROM assistant_grants WHERE user_id = $1 AND client_id = $2", [user["userId"], client_id])
        assert rows[0]["revoked"] is not None


async def test_revoke_unknown_grant_not_revoked(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    assert (await revoke_assistant_grant(db.db, user["userId"], "ghost"))["revoked"] is False


async def test_refresh_rechecks_age_and_kills_tokens(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, user, "read write offline_access")
        await db.db.query(
            "UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [user["userId"]]
        )
        refresh = await _exchange(
            client,
            {"grant_type": "refresh_token", "refresh_token": body["refresh_token"], "client_id": client_id, "resource": config.mcp_resource_url()},
        )
        assert refresh.status_code == 400
        assert refresh.json()["error"] == "access_denied"
        assert await resolve_oauth_token(db.db, body["access_token"]) is None
        assert await resolve_oauth_token(db.db, body["refresh_token"]) is None


async def test_revoke_all_clears_everything(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = await _cookie(user["userId"])
        oauth_query = await _consent_query(client, client_id, cookie)
        await approve_assistant_consent(db.db, user["userId"], {"clientId": client_id, "oauthQuery": oauth_query}, cookie)
        assert (await revoke_all_assistant_grants(db.db, user["userId"]))["revoked"] == 1
        assert await db.db.query('SELECT 1 FROM "oauthAccessToken" WHERE "userId" = $1', [user["userId"]]) == []
        assert await db.db.query('SELECT 1 FROM session WHERE "userId" = $1', [user["userId"]]) == []
        assert await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL", [user["userId"]]) == []


async def test_list_grants_for_settings(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = await _cookie(user["userId"])
        oauth_query = await _consent_query(client, client_id, cookie)
        await approve_assistant_consent(db.db, user["userId"], {"clientId": client_id, "oauthQuery": oauth_query}, cookie)
        grants = await list_assistant_grants(db.db, user["userId"])
        assert len(grants) == 1
        assert grants[0]["clientId"] == client_id
        assert grants[0]["clientName"] == "TestApp"
        assert grants[0]["scopes"] == ["read", "write"]
        assert grants[0]["createdAt"] is not None


async def test_grants_auth_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
    async with await _client() as naked_client:
        naked = await naked_client.get("/api/assistant/grants", headers={"x-forwarded-for": _ip(), **SITE})
        assert naked.status_code == 401, naked.text
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        listed = await client.get("/api/assistant/grants", headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert listed.status_code == 200, listed.text
        cross = await client.post("/api/assistant/grants/revoke", json={"clientId": "x"}, headers={"cookie": app_cookie, "x-forwarded-for": _ip()})
        assert cross.status_code == 403, cross.text
    async with await _client() as naked_client:
        naked_revoke = await naked_client.post("/api/assistant/grants/revoke", json={"clientId": "x"}, headers={"x-forwarded-for": _ip()})
        assert naked_revoke.status_code == 401, naked_revoke.text
        evil_revoke = await naked_client.post(
            "/api/assistant/grants/revoke", json={"clientId": "x"}, headers={"x-forwarded-for": _ip(), "origin": "https://evil.example.com"}
        )
        assert evil_revoke.status_code == 403, evil_revoke.text
        assert "Cross-site request blocked" in evil_revoke.text
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        bad = await client.post(
            "/api/assistant/grants/revoke",
            content="{nope",
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE, "content-type": "application/json"},
        )
        assert bad.status_code == 400, bad.text
        cross_all = await client.post("/api/assistant/grants/revoke-all", json={}, headers={"cookie": app_cookie, "x-forwarded-for": _ip()})
        assert cross_all.status_code == 403, cross_all.text


async def test_grants_revoke_unknown_is_quiet(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/assistant/grants/revoke",
            json={"clientId": "https://unknown.example.com/app"},
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE},
        )
        assert response.status_code == 200, response.text
        assert response.json()["data"]["revoked"] is False


async def test_grants_revoke_all_is_ok(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post("/api/assistant/grants/revoke-all", json={}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert response.status_code == 200, response.text


async def test_revoke_requires_client_id(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/assistant/grants/revoke", json={}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), "Sec-Fetch-Site": "same-origin"}
        )
        assert response.status_code == 400, response.text
        assert "clientId is required" in response.text


async def test_revoke_all_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        naked = await client.post("/api/assistant/grants/revoke-all", headers={"x-forwarded-for": _ip()})
        assert naked.status_code == 401, naked.text
    async with await _client() as evil_client:
        evil = await evil_client.post("/api/assistant/grants/revoke-all", headers={"x-forwarded-for": _ip(), "origin": "https://evil.example.com"})
        assert evil.status_code == 403, evil.text
        assert "Cross-site request blocked" in evil.text
