import json
from urllib.parse import urlencode

import pytest

from app.core import db
from app.domains.connector.mcp.auth import verify_token
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.token_info import introspect
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from tests import world
from tests.connector.assistant import (
    ORIGIN,
    _app_cookie,
    _basic,
    _client,
    _introspect,
    _ip,
    _oauth_user,
    _register,
    _resourceless_token,
    _secret_client,
    _tokens,
)


async def test_introspect_access_token_is_active(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        tokens = await _tokens(client, client_id, actor, "read write", _basic(client_id, secret))
        response = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["active"] is True
        assert body["client_id"] == client_id
        assert body["sub"] == actor["userId"]
        assert body["scope"] == "read write"


async def test_introspect_unknown_token_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        response = await _introspect(client, {"token": "vamo_at_missing"}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_other_client_token_is_active_on_shared_resource(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, _ = await _register(client)
        second_id, second_secret = await _secret_client(client)
        assert second_secret is not None
        first_tokens = await _tokens(client, first_id, actor, "read")
        response = await _introspect(client, {"token": first_tokens["access_token"]}, _basic(second_id, second_secret))
        assert response.status_code == 200, response.text
        assert response.json()["active"] is True


async def test_introspect_refresh_token_with_hint(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _introspect(client, {"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json()["active"] is True


async def test_introspect_wrong_hint_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _introspect(client, {"token": tokens["refresh_token"], "token_type_hint": "access_token"}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_needs_credentials(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _introspect(client, {"token": "vamo_at_missing"})
        assert response.status_code == 401, response.text


async def test_introspect_needs_token(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        response = await _introspect(client, {}, _basic(client_id, secret))
        assert response.status_code == 400, response.text


async def test_introspect_resourceless_token_is_inactive_for_others(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, _ = await _register(client)
        second_id, second_secret = await _secret_client(client)
        assert second_secret is not None
        app_cookie = await _app_cookie(client, actor["email"])
        token = await _resourceless_token(client, first_id, actor, app_cookie)
        response = await _introspect(client, {"token": token}, _basic(second_id, second_secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_expired_refresh_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query(
            'UPDATE "oauthRefreshToken" SET "expiresAt" = now() - interval \'1 hour\' WHERE token = $1', [hash_oauth_token(tokens["refresh_token"])]
        )
        headers = {
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": _ip(),
            "origin": "http://localhost:3000",
            "authorization": _basic(client_id, secret),
        }
        response = await client.post(
            "/api/oauth/oauth2/introspect", content=urlencode({"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}), headers=headers
        )
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_revoked_refresh_row_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query('UPDATE "oauthRefreshToken" SET revoked = now() WHERE token = $1', [hash_oauth_token(tokens["refresh_token"])])
        headers = {
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": _ip(),
            "origin": "http://localhost:3000",
            "authorization": _basic(client_id, secret),
        }
        response = await client.post(
            "/api/oauth/oauth2/introspect", content=urlencode({"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}), headers=headers
        )
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_bearer_prefixed_token(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(client_id, secret)}
        response = await client.post("/api/oauth/oauth2/introspect", content=urlencode({"token": f"Bearer {tokens['access_token']}"}), headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["active"] is True


async def test_introspect_refresh_unknown_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        for body in ({"token": "vamo_rt_ghost"}, {"token": "vamo_rt_ghost", "token_type_hint": "refresh_token"}):
            response = await _introspect(client, body, _basic(client_id, secret))
            assert response.status_code == 200, (body, response.text)
            assert response.json() == {"active": False}


async def test_introspect_refresh_wrong_client_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, first_secret = await _secret_client(client)
        second_id, second_secret = await _secret_client(client)
        tokens = await _tokens(client, first_id, actor, "read write offline_access", _basic(first_id, first_secret))
        response = await _introspect(client, {"token": tokens["refresh_token"]}, _basic(second_id, second_secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_disabled_client_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        other_id, other_secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        await db.db.query('UPDATE "oauthClient" SET disabled = true WHERE "clientId" = $1', [client_id])
        response = await _introspect(client, {"token": tokens["access_token"]}, _basic(other_id, other_secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_dead_token_rows_are_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query(
            'UPDATE "oauthAccessToken" SET "expiresAt" = now() - interval \'1 hour\' WHERE token = $1', [hash_oauth_token(tokens["access_token"])]
        )
        expired = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert expired.status_code == 200, expired.text
        assert expired.json() == {"active": False}
        await db.db.query(
            'UPDATE "oauthRefreshToken" SET scopes = \'["read"]\' WHERE token = $1',
            [hash_oauth_token(tokens["refresh_token"])],
        )
        await db.db.query('DELETE FROM "session" WHERE "userId" = $1', [actor["userId"]])
        dead = await _introspect(client, {"token": tokens["refresh_token"]}, _basic(client_id, secret))
        assert dead.status_code == 200, dead.text
        assert dead.json() == {"active": False}


async def test_introspect_many_resources_is_inactive(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        big = json.dumps([f"https://res{i}.example.com/x" for i in range(65)])
        await db.db.query('UPDATE "oauthAccessToken" SET resources = $1 WHERE token = $2', [big, hash_oauth_token(tokens["access_token"])])
        response = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_introspect_userinfo_resource_token(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        aud = f"{config.oauth_issuer()}/oauth2/userinfo"
        await db.db.query('UPDATE "oauthAccessToken" SET resources = $1 WHERE token = $2', [json.dumps([aud]), hash_oauth_token(tokens["access_token"])])
        response = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json()["active"] is True


async def test_introspect_dead_session_access_is_inactive(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        await db.db.query('UPDATE "session" SET "expiresAt" = now() - interval \'1 hour\' WHERE "userId" = $1', [actor["userId"]])
        response = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert response.status_code == 200, response.text
        assert response.json() == {"active": False}


async def test_verify_unbound_token_branches(database: db.Db) -> None:

    await _oauth_user(await world.player())
    real = await world.player()

    async def _source(raw: str) -> dict[str, object] | None:
        assert raw == "tok"
        return {"userId": real["userId"], "expiresAt": "2030-01-01T00:00:00+00:00"}

    found = await verify_token(db.db, "tok", {"resolve": _source})
    assert found is not None and found["clientId"] == ""
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, $2, $3, $4, $5)",
        [real["userId"], "cid-1", "C1", ["read"], ["player"]],
    )
    bound = await verify_token(db.db, "tok", {"resolve": _source})
    assert bound is not None and bound["clientId"] == "cid-1"
    await db.db.query("UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1", [real["userId"]])
    assert await verify_token(db.db, "tok", {"resolve": _source}) is None


async def test_introspect_missing_token_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        with pytest.raises(OAuthError, match="missing a required token"):
            await introspect(db.db, {}, _basic(client_id, secret), "203.0.113.9")
