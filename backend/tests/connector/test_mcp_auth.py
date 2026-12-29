from __future__ import annotations

import datetime
import hashlib
import json
import secrets

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.accounts.service.accounts import load_actor
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.audit import canonical_json, log_mcp_audit
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token, oauth_token_source
from tests import world
from tests.connector.assistant import _client, _oauth_user, _register


async def _seed_oauth_token(user_id: str, client_id: str, scopes: list[str]) -> str:
    raw = f"vamo_at_{secrets.token_hex(18)}"
    await db.db.query(
        'INSERT INTO "oauthAccessToken" (id, token, "clientId", "userId", "expiresAt", "createdAt", scopes)'
        " VALUES ($1, $2, $3, $4, now() + interval '1 hour', now(), $5)",
        [f"ath-{secrets.token_hex(8)}", hash_oauth_token(raw), client_id, user_id, json.dumps(scopes)],
    )
    return raw


async def _seed_grant(user_id: str, client_id: str, name: str, scopes: list[str], roles: list[str]) -> None:
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, $3, $4, $5)",
        [user_id, client_id, name, scopes, roles],
    )


async def test_verify_returns_null_for_empty_and_garbage(database: db.Db) -> None:
    await world.player()
    assert await mcp_auth.verify_token(db.db, "", oauth_token_source(db.db)) is None
    assert await mcp_auth.verify_token(db.db, "not-a-token", oauth_token_source(db.db)) is None


async def test_verify_serves_identity_scopes_roles_expiry(database: db.Db) -> None:

    coach = await _oauth_user(await world.coach())
    async with await _client() as client:
        client_id, _ = await _register(client, "Claude")
        token = await _seed_oauth_token(coach["userId"], client_id, ["read"])
        await _seed_grant(coach["userId"], client_id, "Claude", ["read", "write"], ["coach"])
        verified = await mcp_auth.verify_token(db.db, token, oauth_token_source(db.db))
        assert verified is not None
        assert verified["userId"] == coach["userId"]
        assert verified["clientId"] == client_id
        assert verified["clientName"] == "Claude"
        assert verified["scopes"] == ["read", "write"]
        assert verified["roles"] == ["coach"]
        assert verified["providerId"] == coach["providerId"]
        assert isinstance(verified["expiresAt"], datetime.datetime)


async def test_verify_falls_back_to_computed_roles_no_grant(database: db.Db) -> None:
    parent = await world.player("Dave Parent")
    await world.junior(parent, "Noah Kid", 2016)

    async def resolve(raw: str) -> dict | None:
        if raw != "unbound-token":
            return None
        return {"userId": parent["userId"], "expiresAt": world.now_utc()}

    verified = await mcp_auth.verify_token(db.db, "unbound-token", {"resolve": resolve})
    assert verified is not None
    assert verified["scopes"] == []
    assert verified["clientId"] == ""
    assert "player" in verified["roles"]
    assert "parent" in verified["roles"]


async def test_actor_layer_refuses_minors(database: db.Db) -> None:
    kid = await world.player("Kid Person")
    actor = await load_actor(db.db, kid["userId"])
    assert actor is not None
    await db.db.query("UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [kid["userId"]])
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [kid["userId"]])
    young = await load_actor(db.db, kid["userId"])
    assert young is not None
    with pytest.raises(AppError) as refused:
        await mcp_auth.assert_adult_mcp_actor(db.db, young)
    assert refused.value.details.get("reason") == mcp_auth.MINOR_CONSENT_REQUIRED
    adult = await world.player("Maya Person")
    grown = await load_actor(db.db, adult["userId"])
    assert grown is not None
    assert await mcp_auth.assert_adult_mcp_actor(db.db, grown) is None


async def test_actor_layer_refuses_junior_linked_player(database: db.Db) -> None:
    guardian = await world.player("Guardian Person")
    junior = await world.junior(guardian, "Teen Junior", 2016)
    linked = await load_actor(db.db, guardian["userId"])
    assert linked is not None
    linked = {**linked, "playerId": junior["id"]}
    with pytest.raises(AppError) as refused:
        await mcp_auth.assert_adult_mcp_actor(db.db, linked)
    assert refused.value.details.get("reason") == mcp_auth.MINOR_CONSENT_REQUIRED


async def test_audit_writes_hashed_canonical_input(database: db.Db) -> None:
    user = await world.player()
    await log_mcp_audit(db.db, user_id=user["userId"], tool="ping", status="ok", input={"b": 2, "a": 1})
    [row] = await db.db.query("SELECT input_hash AS hash, status, command AS cmd FROM assistant_audit_log WHERE user_id = $1", [user["userId"]])
    assert row["status"] == "ok"
    assert row["hash"] == hashlib.sha256(b'{"a":1,"b":2}').hexdigest()
    assert canonical_json({"b": 2, "a": 1}) == '{"a":1,"b":2}'


async def test_tool_call_with_dead_user_is_401(database: db.Db) -> None:
    async def _ghost(_raw: str) -> dict[str, object] | None:
        return {"userId": "ghost", "expiresAt": None}

    assert await mcp_auth.verify_token(db.db, "whatever", {"resolve": _ghost}) is None
    assert await mcp_auth.verify_token(db.db, "whatever", oauth_token_source(db.db)) is None
