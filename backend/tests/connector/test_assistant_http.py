from __future__ import annotations

import json
from urllib.parse import urlencode

from app.core import db
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_thread
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import users
from app.domains.connector.mcp.oauth.tokens import oauth_token_source
from app.domains.connector.mcp.tools import run as tool_run
from app.domains.connector.service import grants
from tests import world
from tests.api.people import on_the_phone
from tests.connector.assistant import SITE, _app_cookie, _client, _ip, _login, _oauth_user, _pkce, _register, _tokens, config


async def _consent_query(client, cookie: str, client_id: str, scope: str) -> str:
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


async def test_consent_preview_decide_list_revoke_over_http(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player("Nia Person"))
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, user["email"])
        preview = await client.get(f"/api/assistant/consent?client_id={client_id}", headers={"cookie": app_cookie, "x-forwarded-for": _ip()})
        assert preview.status_code == 200, preview.text
        assert preview.json()["data"]["clientId"] == client_id
        assert preview.json()["data"]["clientName"] == "TestApp"

        oauth_cookie = users.oauth_session_cookie(await _login(user["userId"]))
        oauth_query = await _consent_query(client, oauth_cookie, client_id, "read write offline_access")
        decided = await client.post(
            "/api/assistant/consent",
            json={"action": "approve", "clientId": client_id, "oauthQuery": oauth_query},
            headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
        )
        assert decided.status_code == 200, decided.text
        url = decided.json()["data"]["url"]
        assert url.startswith("https://client.example.com/callback")
        assert "code=" in url

        listed = await client.get("/api/assistant/grants", headers={"cookie": app_cookie, "x-forwarded-for": _ip()})
        assert listed.status_code == 200
        assert [g["clientId"] for g in listed.json()["data"]["grants"]] == [client_id]

        revoked = await client.post(
            "/api/assistant/grants/revoke", json={"clientId": client_id}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE}
        )
        assert revoked.json() == {"data": {"revoked": True}}
        again = await client.post(
            "/api/assistant/grants/revoke", json={"clientId": client_id}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE}
        )
        assert again.json() == {"data": {"revoked": False}}

        cleared = await client.post("/api/assistant/grants/revoke-all", json={}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert cleared.json() == {"data": {"revoked": 0}}


async def test_assistant_endpoints_require_sign_in(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    async with await _client() as client:
        preview = await client.get("/api/assistant/consent?client_id=x")
        assert preview.status_code == 401
        decided = await client.post("/api/assistant/consent", json={"action": "approve", "clientId": "x"}, headers={"x-forwarded-for": _ip()})
        assert decided.status_code == 401
        listed = await client.get("/api/assistant/grants")
        assert listed.status_code == 401


async def test_narrow_takes_effect_on_next_call(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client, "Claude")
        tokens = await _tokens(client, client_id, user, "read write")
        narrowed = await grants.update_connect_scopes(db.db, user["userId"], client_id, ["read"])
        assert narrowed["grant"]["scopes"] == ["read"]
        verified = await mcp_auth.verify_token(db.db, tokens["access_token"], oauth_token_source(db.db))
        assert verified is not None
        assert verified["scopes"] == ["read"]


async def test_agent_sent_label_shows_to_sender_only(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    coach = await _oauth_user(await world.coach())
    player = await _oauth_user(await world.player())
    requested = await request_connection(db.db, player, coach["userId"], None)
    await accept_request(db.db, coach, requested["requestId"])
    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    async with await _client() as client:
        client_id, _ = await _register(client, "Claude")
        tokens = await _tokens(client, client_id, player, "read write")
        await db.db.query("UPDATE assistant_grants SET client_name = 'Claude' WHERE user_id = $1 AND client_id = $2", [player["userId"], client_id])
        verified = await mcp_auth.verify_token(db.db, tokens["access_token"], oauth_token_source(db.db))
        assert verified is not None
        deps = {"db": db.db, "draftSecret": "test-secret-sent-via"}
        draft = await tool_run.run_tool(
            deps, verified, tokens["access_token"], "player_message_draft", {"threadId": thread["threadId"], "body": "See you Thursday!"}
        )
        assert "ok" in draft
        sent = await tool_run.run_tool(
            deps,
            verified,
            tokens["access_token"],
            "player_message_send",
            {"threadId": thread["threadId"], "body": "See you Thursday!", "draftToken": json.loads(draft["ok"])["draftToken"]},
        )
        assert "ok" in sent
        message_id = json.loads(sent["ok"])["messageId"]
        mine = await client.get(f"/v1/threads/{thread['threadId']}/messages", headers=await on_the_phone(player))
        assert mine.status_code == 200, mine.text
        found = [m for m in mine.json()["messages"] if m["id"] == message_id]
        assert len(found) == 1
        assert found[0]["sentVia"] == "mcp:Claude"
        theirs = await client.get(f"/v1/threads/{thread['threadId']}/messages", headers=await on_the_phone(coach))
        assert theirs.status_code == 200
        other = [m for m in theirs.json()["messages"] if m["id"] == message_id]
        assert len(other) == 1
        assert other[0]["sentVia"] is None
