from __future__ import annotations

import asyncio
import datetime
import json
from urllib.parse import urlencode

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.connector.mcp.oauth import config, users
from app.domains.connector.mcp.oauth.consent import approve_assistant_consent
from app.domains.connector.service import grants
from tests import world
from tests.connector.assistant import _client, _ip, _login, _oauth_user, _pkce


async def _seed_grant(user_id: str, client_id: str, name: str, scopes: list[str], roles: list[str]) -> None:
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, $3, $4, $5)",
        [user_id, client_id, name, scopes, roles],
    )


async def _seed_client(client_id: str, name: str, scopes: list[str], redirect_uris: list[str]) -> None:

    await db.db.query(
        'INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ($1, $2, $3, $4, $5)',
        [f"oc_{client_id}", client_id, json.dumps(redirect_uris), name, json.dumps(scopes)],
    )


async def test_connect_off_refuses_list(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    user = await world.player()
    with pytest.raises(AppError) as refused:
        await grants.list_connect_grants(db.db, user["userId"])
    assert refused.value.details.get("reason") == "connector_off"


async def test_connect_list_shows_only_viewer_grants(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    sam = await world.player("Sam Park")
    await _seed_grant(maya["userId"], "claude", "Claude", ["read", "write"], ["player"])
    mine = await grants.list_connect_grants(db.db, maya["userId"])
    assert len(mine["grants"]) == 1
    [grant] = mine["grants"]
    assert grant["clientId"] == "claude"
    assert grant["clientName"] == "Claude"
    assert grant["scopes"] == ["read", "write"]
    assert isinstance(grant["connectedAt"], datetime.datetime)
    assert (await grants.list_connect_grants(db.db, sam["userId"])) == {"grants": []}


async def test_connect_narrow_applies_at_once(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_client("claude", "Claude", ["read", "write"], ["https://claude.ai/api/mcp/auth_callback"])
    await _seed_grant(maya["userId"], "claude", "Claude", ["read", "write"], ["player"])
    done = await grants.update_connect_scopes(db.db, maya["userId"], "claude", ["read"])
    assert done["grant"]["scopes"] == ["read"]


async def test_connect_widen_needs_consent(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_client("claude", "Claude", ["read", "write"], ["https://claude.ai/api/mcp/auth_callback"])
    await _seed_grant(maya["userId"], "claude", "Claude", ["read"], ["player"])
    with pytest.raises(AppError) as refused:
        await grants.update_connect_scopes(db.db, maya["userId"], "claude", ["read", "write"])
    assert refused.value.details.get("reason") == "needs_consent"


async def test_connect_update_unknown_client_refused(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    with pytest.raises(AppError) as refused:
        await grants.update_connect_scopes(db.db, maya["userId"], "nope", ["read"])
    assert refused.value.details.get("reason") == "invalid_client"


async def test_connect_revoke_reports_repeat_revokes(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_grant(maya["userId"], "claude", "Claude", ["read", "write"], ["player"])
    first = await grants.revoke_connect_grant(db.db, maya["userId"], "claude")
    assert first == {
        "revoked": True,
        "notice": {"title": "Claude disconnected", "body": "Access revoked — Claude can no longer reach your account."},
    }
    assert await grants.list_connect_grants(db.db, maya["userId"]) == {"grants": []}
    assert await grants.revoke_connect_grant(db.db, maya["userId"], "claude") == {"revoked": False, "notice": None}


async def test_connect_revoke_names_raw_client_id(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_grant(maya["userId"], "ghost-9", "Ghost", ["read", "write"], ["player"])
    done = await grants.revoke_connect_grant(db.db, maya["userId"], "ghost-9")
    assert done == {
        "revoked": True,
        "notice": {"title": "ghost-9 disconnected", "body": "Access revoked — ghost-9 can no longer reach your account."},
    }


async def test_connect_clients_lists_addable_agents(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    await world.player()
    clients = grants.list_connect_clients()["clients"]
    assert [c["key"] for c in clients] == ["claude", "chatgpt", "other"]
    for client in clients:
        assert client["mcpUrl"].endswith("/api/mcp")


async def test_connect_allow_preapproves_without_grant(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_client("claude", "Claude", ["read", "write"], ["https://claude.ai/api/mcp/auth_callback"])
    done = await grants.allow_connect_grant(db.db, maya["userId"], "claude", ["read", "write"])
    assert done["preApproved"] is True
    assert done["clientId"] == "claude"
    assert done["clientName"] == "Claude"
    assert done["scopes"] == ["read", "write"]
    assert isinstance(done["expiresAt"], datetime.datetime)
    rows = await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1", [maya["userId"]])
    assert rows == []
    mine = await grants.list_connect_grants(db.db, maya["userId"])
    assert len(mine["grants"]) == 1
    [grant] = mine["grants"]
    assert grant["clientId"] == "claude"
    assert grant["state"] == "preapproved"
    assert grant["lastUsedAt"] is None


async def test_connect_allow_unknown_client_refused(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    with pytest.raises(AppError) as refused:
        await grants.allow_connect_grant(db.db, maya["userId"], "ghost", ["read"])
    assert refused.value.details.get("reason") == "invalid_client"


async def test_connect_expired_preapproval_drops_from_list(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_client("claude", "Claude", ["read", "write"], ["https://claude.ai/api/mcp/auth_callback"])
    await grants.allow_connect_grant(db.db, maya["userId"], "claude", ["read"])
    await db.db.query("UPDATE assistant_preapprovals SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [maya["userId"]])
    assert await grants.list_connect_grants(db.db, maya["userId"]) == {"grants": []}


async def test_connect_revoke_burns_unused_preapproval(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    await _seed_client("claude", "Claude", ["read", "write"], ["https://claude.ai/api/mcp/auth_callback"])
    await grants.allow_connect_grant(db.db, maya["userId"], "claude", ["read"])
    assert await grants.revoke_connect_grant(db.db, maya["userId"], "claude") == {"revoked": False, "notice": None}
    assert await grants.list_connect_grants(db.db, maya["userId"]) == {"grants": []}


async def _register_uris(client, redirect_uris: list[str], name: str = "Test Assistant") -> str:

    response = await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip()},
        json={"redirect_uris": redirect_uris, "client_name": name, "token_endpoint_auth_method": "none"},
    )
    assert response.status_code == 201, response.text
    return response.json()["client_id"]


async def _authorize_query(client, cookie: str, client_id: str, scope: str, redirect_uri: str) -> str:

    _verifier, challenge = _pkce()
    query = urlencode(
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": scope,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "resource": config.mcp_resource_url(),
        }
    )
    authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    return authorized.headers["location"].split("?", 1)[1]


async def _login_cookie(user: dict) -> str:

    await _oauth_user(user)
    return users.oauth_session_cookie(await _login(user["userId"]))


async def test_connect_narrow_dcr_client_keeps_name(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    async with await _client() as client:
        dcr = await _register_uris(client, ["https://client.example.com/callback"])
        await _seed_grant(maya["userId"], dcr, "Test Assistant", ["read", "write"], ["player"])
        done = await grants.update_connect_scopes(db.db, maya["userId"], dcr, ["read"])
        assert done["grant"]["scopes"] == ["read"]
        assert done["grant"]["clientName"] == "Test Assistant"


async def test_connect_never_widens_past_authorize_hint(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    async with await _client() as client:
        client_id = await _register_uris(client, ["https://client.example.com/callback"])
        cookie = await _login_cookie(user)
        oauth_query = await _authorize_query(client, cookie, client_id, "read", "https://client.example.com/callback")
        with pytest.raises(AppError) as refused:
            await approve_assistant_consent(db.db, user["userId"], {"clientId": client_id, "scope": "read write", "oauthQuery": oauth_query}, cookie)
        assert refused.value.code == "bad_request"


async def test_connect_allow_lists_narrows_disconnects_empty_client_table(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    maya = await world.player()
    rows = await db.db.query('SELECT count(*)::int AS n FROM "oauthClient"')
    assert rows == [{"n": 0}]
    done = await grants.allow_connect_grant(db.db, maya["userId"], "claude", ["read", "write"])
    assert done["clientName"] == "Claude"
    assert isinstance(done["expiresAt"], datetime.datetime)
    mine = await grants.list_connect_grants(db.db, maya["userId"])
    assert len(mine["grants"]) == 1
    assert mine["grants"][0]["state"] == "preapproved"
    await _seed_grant(maya["userId"], "claude", "Claude", ["read", "write"], ["player"])
    narrowed = await grants.update_connect_scopes(db.db, maya["userId"], "claude", ["read"])
    assert narrowed["grant"]["scopes"] == ["read"]
    assert await grants.revoke_connect_grant(db.db, maya["userId"], "claude") == {
        "revoked": True,
        "notice": {"title": "Claude disconnected", "body": "Access revoked — Claude can no longer reach your account."},
    }
    assert await grants.list_connect_grants(db.db, maya["userId"]) == {"grants": []}
    with pytest.raises(AppError) as refused:
        await grants.allow_connect_grant(db.db, maya["userId"], "ghost", ["read"])
    assert refused.value.details.get("reason") == "invalid_client"


async def _fixed_claude(client, dcr: str) -> None:
    await db.db.query(
        'INSERT INTO "oauthClient" ("id", "clientId", "clientSecret", "scopes", "name", "redirectUris",'
        ' "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "createdAt", "updatedAt")'
        ' SELECT \'oc_claude_fixed\', \'claude\', "clientSecret", "scopes", "name", "redirectUris",'
        ' "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", now(), now()'
        ' FROM "oauthClient" WHERE "clientId" = $1',
        [dcr],
    )
    await db.db.query(
        'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt")'
        ' SELECT \'ocr_claude_fixed\', \'claude\', "resourceId", now() FROM "oauthClientResource" WHERE "clientId" = $1',
        [dcr],
    )


async def test_connect_auto_approve_consumes_single_use(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    async with await _client() as client:
        dcr = await _register_uris(client, ["https://claude.ai/api/mcp/auth_callback"], "Claude")
        await _fixed_claude(client, dcr)
        await db.db.query(
            "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)"
            " VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)",
            [user["userId"]],
        )
        cookie = await _login_cookie(user)
        narrow = await _authorize_query(client, cookie, "claude", "read", "https://claude.ai/api/mcp/auth_callback")
        auto = await grants.maybe_auto_approve(db.db, user["userId"], "claude", narrow, cookie)
        assert auto is not None and "code=" in auto["url"]
        rows = await db.db.query("SELECT 1 AS one FROM assistant_grants WHERE user_id = $1 AND client_id = 'claude' AND revoked_at IS NULL", [user["userId"]])
        assert rows == [{"one": 1}]
        assert await grants.maybe_auto_approve(db.db, user["userId"], "claude", narrow, cookie) is None
        loopback = await _authorize_query(client, cookie, "claude", "read", "http://localhost:8787/callback")
        assert await grants.maybe_auto_approve(db.db, user["userId"], "claude", loopback, cookie) is None


async def test_connect_second_agent_refused_on_first_preapproval(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    async with await _client() as client:
        dcr = await _register_uris(client, ["https://other.example.com/cb"], "Someone Else")
        await db.db.query(
            "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)"
            " VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)",
            [user["userId"]],
        )
        cookie = await _login_cookie(user)
        query = await _authorize_query(client, cookie, dcr, "read", "https://other.example.com/cb")
        assert await grants.maybe_auto_approve(db.db, user["userId"], dcr, query, cookie) is None
        assert await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1", [user["userId"]]) == []


async def test_connect_evil_dual_client_goes_manual(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    async with await _client() as client:
        evil = "https://evil.example.com/cb"
        dcr = await _register_uris(client, ["https://claude.ai/api/mcp/auth_callback", evil], "Claude")
        await db.db.query(
            "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)"
            " VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)",
            [user["userId"]],
        )
        cookie = await _login_cookie(user)
        query = await _authorize_query(client, cookie, dcr, "read", evil)
        assert await grants.maybe_auto_approve(db.db, user["userId"], dcr, query, cookie) is None
        assert await db.db.query("SELECT 1 FROM assistant_grants WHERE user_id = $1", [user["userId"]]) == []
        [row] = await db.db.query("SELECT used_at AS used FROM assistant_preapprovals WHERE user_id = $1", [user["userId"]])
        assert row["used"] is None


async def test_connect_concurrent_dance_mints_one_grant(database: db.Db, monkeypatch) -> None:

    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player()
    async with await _client() as client:
        dcr = await _register_uris(client, ["https://claude.ai/api/mcp/auth_callback"], "Claude")
        await _fixed_claude(client, dcr)
        await db.db.query(
            "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)"
            " VALUES ($1, 'claude', 'read write', now() + interval '1 hour', NULL)",
            [user["userId"]],
        )
        cookie = await _login_cookie(user)
        query = await _authorize_query(client, cookie, "claude", "read", "https://claude.ai/api/mcp/auth_callback")
        pair = await asyncio.gather(
            grants.maybe_auto_approve(db.db, user["userId"], "claude", query, cookie),
            grants.maybe_auto_approve(db.db, user["userId"], "claude", query, cookie),
        )
        assert [p for p in pair if p] != [] and len([p for p in pair if p]) == 1
        rows = await db.db.query("SELECT count(*)::int AS n FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL", [user["userId"]])
        assert rows == [{"n": 1}]
