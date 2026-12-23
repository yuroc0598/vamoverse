import base64
import datetime
import hashlib
import json
import secrets
from typing import Any
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import pytest

from app.core import db, settings
from app.core.errors import AppError
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_thread
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import config, users
from app.domains.connector.mcp.oauth.tokens import oauth_token_source
from app.domains.connector.mcp.tools import run as tool_run
from app.main import app
from tests import world

SITE = {"Sec-Fetch-Site": "same-origin"}

_ip_count = 0


def _ip() -> str:
    global _ip_count
    _ip_count += 1
    return f"203.0.113.{_ip_count % 250 + 1}"


def _pkce() -> tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def _register(client: httpx.AsyncClient, name: str = "TestApp", method: str = "none") -> tuple[str, str | None]:
    response = await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip()},
        json={
            "redirect_uris": ["https://client.example.com/callback"],
            "client_name": name,
            "token_endpoint_auth_method": method,
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return body["client_id"], body.get("client_secret")


async def _login(user_id: str) -> str:
    session = await users.create_oauth_login_session(user_id)
    return session["token"]


async def _oauth_user(actor: dict[str, Any]) -> dict[str, Any]:
    await users.ensure_oauth_user(db.db, {"id": actor["userId"], "email": actor["email"], "name": actor["displayName"] or "Test User"})
    return actor


async def _app_cookie(client: httpx.AsyncClient, email: str) -> str:
    response = await client.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test", "x-forwarded-for": _ip()}, json={"email": email, "verify": False})
    assert response.status_code == 200, response.text
    return response.headers["set-cookie"].split(";")[0]


async def _code(client: httpx.AsyncClient, client_id: str, oauth_cookie: str, app_cookie: str, scope: str, prompt: str | None = None) -> tuple[str, str]:
    verifier, challenge = _pkce()
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": "https://client.example.com/callback",
        "scope": scope,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "resource": config.mcp_resource_url(),
        "state": "test",
    }
    if prompt is not None:
        params["prompt"] = prompt
    query = urlencode(params)
    authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    location = authorized.headers["location"]
    assert "code=" not in urlsplit(location).query, location
    oauth_query = urlsplit(location).query
    approved = await client.post(
        "/api/assistant/consent",
        json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
        headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
    )
    assert approved.status_code == 200, approved.text
    code = parse_qs(urlsplit(approved.json()["data"]["url"]).query)["code"][0]
    return code, verifier


async def _exchange(client: httpx.AsyncClient, form: dict[str, str], auth: str | None = None) -> httpx.Response:
    headers = {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": _ip(),
        "origin": "http://localhost:3000",
    }
    if auth is not None:
        headers["authorization"] = auth
    return await client.post("/api/oauth/oauth2/token", content=urlencode(form), headers=headers)


def _basic(client_id: str, secret: str) -> str:
    return "Basic " + base64.b64encode(f"{client_id}:{secret}".encode()).decode()


async def _tokens(client: httpx.AsyncClient, client_id: str, actor: dict[str, Any], scope: str = "read write", auth: str | None = None) -> dict[str, Any]:
    oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
    app_cookie = await _app_cookie(client, actor["email"])
    code, verifier = await _code(client, client_id, oauth_cookie, app_cookie, scope)
    response = await _exchange(
        client,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://client.example.com/callback",
            "client_id": client_id,
            "code_verifier": verifier,
            "resource": config.mcp_resource_url(),
        },
        auth,
    )
    assert response.status_code == 200, response.text
    return response.json()


def _deps() -> dict[str, Any]:
    return {"db": db.db, "draftSecret": settings.secret("MCP_DRAFT_SECRET")}


async def _verified(token: str) -> dict[str, Any]:
    verified = await mcp_auth.verify_token(db.db, token, oauth_token_source(db.db))
    assert verified is not None
    return verified


async def test_assistant_journey_register_code_token_refresh_revoke(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, secret = await _register(client, "JourneyApp", "client_secret_basic")
        assert secret
        basic = _basic(client_id, secret)
        body = await _tokens(client, client_id, user, "read write offline_access", basic)
        assert set(body) >= {"access_token", "refresh_token", "token_type", "expires_in", "scope"}
        assert body["token_type"] == "Bearer"

        userinfo = await client.get(
            "/api/oauth/oauth2/userinfo",
            headers={"authorization": f"Bearer {body['access_token']}", "x-forwarded-for": _ip()},
        )
        assert userinfo.status_code == 400
        assert userinfo.json()["error"] == "invalid_scope"

        refresh = await _exchange(
            client,
            {
                "grant_type": "refresh_token",
                "refresh_token": body["refresh_token"],
                "client_id": client_id,
            },
            basic,
        )
        assert refresh.status_code == 200, refresh.text
        rotated = refresh.json()
        assert rotated["access_token"] != body["access_token"]

        introspect = await client.post(
            "/api/oauth/oauth2/introspect",
            data={"token": rotated["access_token"]},
            headers={"authorization": basic, "x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        )
        assert introspect.json()["active"] is True

        revoked = await client.post(
            "/api/oauth/oauth2/revoke",
            data={"token": rotated["refresh_token"]},
            headers={"authorization": basic, "x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        )
        assert revoked.status_code == 200
        gone = await client.post(
            "/api/oauth/oauth2/introspect",
            data={"token": rotated["access_token"]},
            headers={"authorization": basic, "x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        )
        assert gone.json()["active"] is False


async def test_code_single_use_wrong_verifier_wrong_redirect(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        _ = users.oauth_session_cookie(await _login(user["userId"]))
        app_cookie = await _app_cookie(client, user["email"])

        async def fresh_code() -> tuple[str, str]:
            fresh_oauth = users.oauth_session_cookie(await _login(user["userId"]))
            return await _code(client, client_id, fresh_oauth, app_cookie, "read", prompt="consent")

        code, verifier = await fresh_code()
        base = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://client.example.com/callback",
            "client_id": client_id,
            "resource": config.mcp_resource_url(),
        }
        assert (await _exchange(client, {**base, "code_verifier": verifier})).status_code == 200
        reused = await _exchange(client, {**base, "code_verifier": verifier})
        assert reused.status_code == 400
        assert reused.json()["error"] == "invalid_grant"

        code2, _ = await fresh_code()
        bad_verifier = await _exchange(client, {**base, "code": code2, "code_verifier": "wrong"})
        assert bad_verifier.status_code == 400

        code3, verifier3 = await fresh_code()
        bad_redirect = await _exchange(client, {**base, "code": code3, "code_verifier": verifier3, "redirect_uri": "https://evil.example.com/"})
        assert bad_redirect.status_code == 400


async def test_refresh_reuse_kills_grant_and_expired_token_fails(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, user, "read write offline_access")
        rotated = (
            await _exchange(
                client,
                {
                    "grant_type": "refresh_token",
                    "refresh_token": body["refresh_token"],
                    "client_id": client_id,
                },
            )
        ).json()
        await db.db.query('UPDATE "oauthRefreshToken" SET "rotationReplayExpiresAt" = now() - interval \'1 hour\' WHERE "userId" = $1', [user["userId"]])
        replay = await _exchange(
            client,
            {
                "grant_type": "refresh_token",
                "refresh_token": body["refresh_token"],
                "client_id": client_id,
            },
        )
        assert replay.status_code == 400
        dead = await _exchange(
            client,
            {
                "grant_type": "refresh_token",
                "refresh_token": rotated["refresh_token"],
                "client_id": client_id,
            },
        )
        assert dead.status_code == 400
        assert dead.json()["error"] == "invalid_grant"

        await db.db.query('UPDATE "oauthAccessToken" SET "expiresAt" = now() - interval \'1 hour\' WHERE "userId" = $1', [user["userId"]])
        expired = await client.get("/api/oauth/oauth2/userinfo", headers={"authorization": f"Bearer {rotated['access_token']}"})
        assert expired.status_code == 401


async def test_deny_leaves_no_grant_and_grants_stay_private(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    user = await _oauth_user(await world.player())
    other = await _oauth_user(await world.player("Other Person"))
    async with await _client() as client:
        client_id, _ = await _register(client)
        oauth_cookie = users.oauth_session_cookie(await _login(user["userId"]))
        app_cookie = await _app_cookie(client, user["email"])
        _verifier, challenge = _pkce()
        query = urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://client.example.com/callback",
                "scope": "read",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "resource": config.mcp_resource_url(),
                "state": "test",
            }
        )
        authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
        oauth_query = urlsplit(authorized.headers["location"]).query
        denied = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "deny"},
            headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
        )
        assert denied.status_code == 200
        assert "error=access_denied" in denied.json()["data"]["url"]
        rows = await db.db.query('SELECT * FROM "assistant_grants" WHERE "user_id" = $1', [user["userId"]])
        assert rows == []
        other_rows = await db.db.query('SELECT * FROM "assistant_grants" WHERE "user_id" = $1', [other["userId"]])
        assert other_rows == []


async def test_tools_one_success_per_role(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    coach = await _oauth_user(await world.coach())
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    player = await _oauth_user(await world.player())
    parent = await _oauth_user(await world.player("Parent Person"))
    await world.junior(parent, "Junior Person", datetime.date.today().year - 10)
    async with await _client() as client:
        client_id, _ = await _register(client, "ToolsApp")
        coach_tokens = await _tokens(client, client_id, coach, "read write")
        player_tokens = await _tokens(client, client_id, player, "read write")
        parent_tokens = await _tokens(client, client_id, parent, "read write")

        coach_call = await tool_run.run_tool(_deps(), await _verified(coach_tokens["access_token"]), coach_tokens["access_token"], "coach_schedule_list", {})
        assert "ok" in coach_call

        hitter_call = await tool_run.run_tool(_deps(), await _verified(coach_tokens["access_token"]), coach_tokens["access_token"], "hitter_sessions", {})
        assert "ok" in hitter_call

        player_call = await tool_run.run_tool(
            _deps(), await _verified(player_tokens["access_token"]), player_tokens["access_token"], "player_lessons", {"scope": "upcoming"}
        )
        assert "ok" in player_call

        lesson = await world.lesson(coach)
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
        booked = await tool_run.run_tool(
            _deps(), await _verified(player_tokens["access_token"]), player_tokens["access_token"], "player_book_session", {"sessionId": session["id"]}
        )
        assert "ok" in booked

        parent_call = await tool_run.run_tool(_deps(), await _verified(parent_tokens["access_token"]), parent_tokens["access_token"], "parent_children", {})
        assert "ok" in parent_call


async def test_small_scope_minor_and_off_refused(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    coach = await _oauth_user(await world.coach())
    async with await _client() as client:
        client_id, _ = await _register(client, "RefuseApp")
        read_only = await _tokens(client, client_id, coach, "read")
        with pytest.raises(AppError) as refused:
            await tool_run.run_tool(
                _deps(),
                await _verified(read_only["access_token"]),
                read_only["access_token"],
                "coach_availability_set",
                {"hours": [], "gapMinutes": 0},
            )
        assert refused.value.details.get("reason") == "insufficient_scope"

        full = await _tokens(client, client_id, coach, "read write")
        await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [coach["userId"]])
        with pytest.raises(AppError) as minor:
            await tool_run.run_tool(_deps(), await _verified(full["access_token"]), full["access_token"], "coach_schedule_list", {})
        assert minor.value.details.get("reason") == "minor_consent_required"

        oauth_cookie = users.oauth_session_cookie(await _login(coach["userId"]))
        app_cookie = await _app_cookie(client, coach["email"])
        _verifier, challenge = _pkce()
        query = urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://client.example.com/callback",
                "scope": "read",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "resource": config.mcp_resource_url(),
                "state": "test",
            }
        )
        authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
        oauth_query = urlsplit(authorized.headers["location"]).query
        blocked = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
            headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
        )
        assert blocked.status_code == 403

        monkeypatch.setenv("VAMO_CONNECTOR", "0")
        off = await client.post(
            "/api/mcp",
            content='{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}',
            headers={"content-type": "application/json", "accept": "application/json, text/event-stream", "x-forwarded-for": _ip()},
        )
        assert off.status_code == 404


async def test_message_draft_send_reuse_and_tamper(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    coach = await _oauth_user(await world.coach())
    player = await _oauth_user(await world.player())
    requested = await request_connection(db.db, player, coach["userId"], None)
    await accept_request(db.db, coach, requested["requestId"])
    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    async with await _client() as client:
        client_id, _ = await _register(client, "DraftApp")
        player_tokens = await _tokens(client, client_id, player, "read write")
        verified = await _verified(player_tokens["access_token"])
        draft = await tool_run.run_tool(
            _deps(),
            verified,
            player_tokens["access_token"],
            "player_message_draft",
            {"threadId": thread["threadId"], "body": "Hello from the test"},
        )
        assert "ok" in draft
        draft_token = json.loads(draft["ok"])["draftToken"]
        first = await tool_run.run_tool(
            _deps(),
            verified,
            player_tokens["access_token"],
            "player_message_send",
            {"threadId": thread["threadId"], "body": "Hello from the test", "draftToken": draft_token},
        )
        assert "ok" in first
        again = await tool_run.run_tool(
            _deps(),
            verified,
            player_tokens["access_token"],
            "player_message_send",
            {"threadId": thread["threadId"], "body": "Hello from the test", "draftToken": draft_token},
        )
        assert "ok" in again
        tampered = await tool_run.run_tool(
            _deps(),
            verified,
            player_tokens["access_token"],
            "player_message_send",
            {"threadId": thread["threadId"], "body": "Hello from the test", "draftToken": draft_token + "x"},
        )
        assert tampered.get("playerError") is not None or tampered.get("isError") is not None

        stranger = await _oauth_user(await world.player("Stranger Person"))
        stranger_tokens = await _tokens(client, client_id, stranger, "read write")
        foreign = await tool_run.run_tool(
            _deps(),
            await _verified(stranger_tokens["access_token"]),
            stranger_tokens["access_token"],
            "player_message_draft",
            {"threadId": thread["threadId"], "body": "Intruding"},
        )
        assert foreign.get("playerError") is not None or foreign.get("isError") is not None
