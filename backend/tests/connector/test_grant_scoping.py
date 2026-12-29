from __future__ import annotations

import json
import secrets

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth.revoke import revoke_assistant_grant
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token, oauth_token_source
from tests import world
from tests.connector.assistant import _client, _oauth_user, _register, _tokens


async def test_two_agents_keep_own_scopes_and_revoke_separately(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_a, _ = await _register(client, "Claude")
        client_b, _ = await _register(client, "ChatGPT")
        tokens_a = await _tokens(client, client_a, user, "read")
        tokens_b = await _tokens(client, client_b, user, "read write")
        src = oauth_token_source(db.db)

        verified_a = await mcp_auth.verify_token(db.db, tokens_a["access_token"], src)
        assert verified_a is not None
        assert verified_a["userId"] == user["userId"]
        assert verified_a["clientId"] == client_a
        assert verified_a["scopes"] == ["read"]
        verified_b = await mcp_auth.verify_token(db.db, tokens_b["access_token"], src)
        assert verified_b is not None
        assert verified_b["clientId"] == client_b
        assert verified_b["scopes"] == ["read", "write"]

        with pytest.raises(AppError) as refused:
            await mcp_auth.authorize_mcp_tool(db.db, verified_a, {"tool": "probe", "command": "messages.send", "scopes": ["write"]})
        assert refused.value.details.get("reason") == "insufficient_scope"
        allowed = await mcp_auth.authorize_mcp_tool(db.db, verified_b, {"tool": "probe", "command": "messages.send", "scopes": ["write"]})
        assert allowed["grantId"]

        await db.db.query("UPDATE assistant_grants SET last_used_at = NULL WHERE user_id = $1", [user["userId"]])
        await mcp_auth.verify_token(db.db, tokens_a["access_token"], src)
        stamps = await db.db.query("SELECT client_id AS id, last_used_at AS used FROM assistant_grants WHERE user_id = $1", [user["userId"]])
        by_id = {r["id"]: r["used"] for r in stamps}
        assert by_id[client_a] is not None
        assert by_id[client_b] is None

        await revoke_assistant_grant(db.db, user["userId"], client_b)
        assert await mcp_auth.verify_token(db.db, tokens_b["access_token"], src) is None
        survived = await mcp_auth.verify_token(db.db, tokens_a["access_token"], src)
        assert survived is not None and survived["clientId"] == client_a


async def test_token_without_grant_verifies_null(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_a, _ = await _register(client, "Claude")
        ghost, _ = await _register(client, "Ghost")
        client_b, _ = await _register(client, "ChatGPT")
        tokens_a = await _tokens(client, client_a, user, "read")
        src = oauth_token_source(db.db)

        [row] = await db.db.query('SELECT * FROM "oauthAccessToken" WHERE token = $1', [hash_oauth_token(tokens_a["access_token"])])
        ghost_raw = f"vamo_at_{secrets.token_hex(18)}"
        scopes = row["scopes"] if isinstance(row["scopes"], str) else json.dumps(row["scopes"])
        resources = row["resources"] if isinstance(row["resources"], str) else json.dumps(row["resources"])
        await db.db.query(
            'INSERT INTO "oauthAccessToken" (id, token, "userId", "clientId", "expiresAt", scopes, resources, "createdAt")'
            " VALUES ($1, $2, $3, $4, $5, $6, $7, now())",
            [f"ghost-{secrets.token_hex(8)}", hash_oauth_token(ghost_raw), row["userId"], ghost, row["expiresAt"], scopes, resources],
        )
        assert await mcp_auth.verify_token(db.db, ghost_raw, src) is None

        tokens_b = await _tokens(client, client_b, user, "read write")
        await revoke_assistant_grant(db.db, user["userId"], client_b)
        assert await mcp_auth.verify_token(db.db, tokens_b["access_token"], src) is None
        survived = await mcp_auth.verify_token(db.db, tokens_a["access_token"], src)
        assert survived is not None and survived["clientId"] == client_a
