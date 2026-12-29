from __future__ import annotations

import asyncio
import json
import secrets

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.connector.service.preapprovals import (
    check_preapproval_allowed,
    consume_preapproval,
    family_for_redirect_uri,
    match_preapproval,
    upsert_preapproval,
)
from tests import world
from tests.connector.assistant import _client, _ip


async def _register(client, redirect_uris: list[str], name: str = "Test Assistant") -> str:
    response = await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip()},
        json={"redirect_uris": redirect_uris, "client_name": name, "token_endpoint_auth_method": "none"},
    )
    assert response.status_code == 201, response.text
    return response.json()["client_id"]


@pytest.mark.parametrize(
    "uri,family",
    [
        ("https://claude.ai/api/mcp/auth_callback", "claude"),
        ("https://chatgpt.com/connector_platform_oauth_redirect", "chatgpt"),
        ("https://chatgpt.com/connector/oauth/abc123", "chatgpt"),
        ("https://client.example.com/callback", None),
        ("https://claude.ai.evil.com/callback", None),
        ("http://localhost:8787/callback", None),
        ("not-a-url", None),
    ],
)
def test_preapproval_family_follows_redirect_host(uri: str, family: str | None) -> None:
    assert family_for_redirect_uri(uri) == family


def test_preapproval_other_never_matches() -> None:
    assert family_for_redirect_uri("https://other-assistant.example.com/cb") is None


async def test_preapproval_match_consumes_single_use(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    async with await _client() as client:
        client_id = await _register(client, ["https://claude.ai/api/mcp/auth_callback"], "Claude")
        await upsert_preapproval(db.db, user["userId"], "claude", "read write")
        match = await match_preapproval(db.db, user["userId"], client_id, "read", "https://claude.ai/api/mcp/auth_callback")
        assert match is not None and match["family"] == "claude"
        assert await consume_preapproval(db.db, user["userId"], "claude") is True
        assert await consume_preapproval(db.db, user["userId"], "claude") is False
        assert await match_preapproval(db.db, user["userId"], client_id, "read", "https://claude.ai/api/mcp/auth_callback") is None


async def test_preapproval_binds_request_redirect(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    async with await _client() as client:
        claude_cb = "https://claude.ai/api/mcp/auth_callback"
        evil = "https://evil.example.com/cb"
        client_id = await _register(client, [claude_cb, evil], "Claude")
        await upsert_preapproval(db.db, user["userId"], "claude", "read write")
        assert await match_preapproval(db.db, user["userId"], client_id, "read", evil) is None
        assert await match_preapproval(db.db, user["userId"], client_id, "read", "https://unregistered.example.com/cb") is None
        assert (await match_preapproval(db.db, user["userId"], client_id, "read", claude_cb)) is not None


async def test_preapproval_concurrent_consume_single_winner(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    await upsert_preapproval(db.db, user["userId"], "claude", "read")
    wins = await asyncio.gather(
        consume_preapproval(db.db, user["userId"], "claude"),
        consume_preapproval(db.db, user["userId"], "claude"),
    )
    assert [w for w in wins if w] == [True]


async def test_preapproval_accepts_hyphen_scope(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    async with await _client() as client:
        client_id = await _register(client, ["https://claude.ai/api/mcp/auth_callback"])
        await upsert_preapproval(db.db, user["userId"], "claude", "read-write")
        match = await match_preapproval(db.db, user["userId"], client_id, "read write", "https://claude.ai/api/mcp/auth_callback")
        assert match is not None and match["family"] == "claude"


@pytest.mark.parametrize(
    "redirect_uri,family,scope,want",
    [
        ("https://client.example.com/callback", "claude", "read", "read"),
        ("https://evil.example.com/cb", "claude", "read", "read"),
        ("https://claude.ai/api/mcp/auth_callback", "claude", "read", "read write"),
        ("https://client.example.com/callback", "other", "read write", "read"),
    ],
)
async def test_preapproval_no_match_matrix(database: db.Db, monkeypatch, redirect_uri: str, family: str, scope: str, want: str) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    async with await _client() as client:
        client_id = await _register(client, [redirect_uri], "Claude Official")
        await upsert_preapproval(db.db, user["userId"], family, scope)
        assert await match_preapproval(db.db, user["userId"], client_id, want, redirect_uri) is None


async def test_preapproval_expired_or_other_user_no_match(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    stranger = await world.player("Sam Stranger")
    async with await _client() as client:
        client_id = await _register(client, ["https://claude.ai/api/mcp/auth_callback"])
        await upsert_preapproval(db.db, user["userId"], "claude", "read")
        await db.db.query("UPDATE assistant_preapprovals SET expires_at = now() - interval '1 hour' WHERE user_id = $1", [user["userId"]])
        assert await match_preapproval(db.db, user["userId"], client_id, "read", "https://claude.ai/api/mcp/auth_callback") is None
        assert await match_preapproval(db.db, stranger["userId"], client_id, "read", "https://claude.ai/api/mcp/auth_callback") is None


async def test_preapproval_audits_create_and_consume(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await world.player("Pat User")
    await upsert_preapproval(db.db, user["userId"], "claude", "read")
    assert await consume_preapproval(db.db, user["userId"], "claude") is True
    rows = await db.db.query("SELECT command, status FROM assistant_audit_log WHERE user_id = $1 ORDER BY created_at, command", [user["userId"]])
    assert [f"{r['command']}:{r['status']}" for r in rows] == ["preapproval.create:ok", "preapproval.consume:ok"]


async def test_preapproval_refuses_minor_with_audit(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    young = await world.player("Young Kid")
    await db.db.query("UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [young["userId"]])
    with pytest.raises(AppError) as refused:
        await check_preapproval_allowed(db.db, young["userId"])
    assert refused.value.details.get("reason") == "minor_consent_required"
    rows = await db.db.query("SELECT status FROM assistant_audit_log WHERE user_id = $1", [young["userId"]])
    assert rows[0]["status"] == "denied"


async def test_preapproval_allows_setup_adult(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    adult = await world.player("Adult Person")
    assert await check_preapproval_allowed(db.db, adult["userId"]) is None


async def test_name_trigger_renames_fake_claude(database: db.Db) -> None:
    [row] = await db.db.query(
        'INSERT INTO "oauthClient" (id, "clientId", name, scopes, "redirectUris") VALUES ($1, $2, $3, \'[]\', $4::jsonb) RETURNING name',
        [f"oac-test-{secrets.token_hex(4)}", f"cid-{secrets.token_hex(4)}", "Claude", json.dumps(["https://evil.example/cb"])],
    )
    assert row["name"] == "evil.example"


async def test_name_trigger_keeps_real_claude(database: db.Db) -> None:
    [row] = await db.db.query(
        'INSERT INTO "oauthClient" (id, "clientId", name, scopes, "redirectUris") VALUES ($1, $2, $3, \'[]\', $4::jsonb) RETURNING name',
        [
            f"oac-test-{secrets.token_hex(4)}",
            f"cid-{secrets.token_hex(4)}",
            "Claude",
            json.dumps(["https://claude.ai/api/mcp/auth_callback"]),
        ],
    )
    assert row["name"] == "Claude"
