import json
from urllib.parse import urlencode

import pytest

from app.core import db
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.request_validate import validate_userinfo_body
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from tests import world
from tests.connector.assistant import (
    ORIGIN,
    _basic,
    _client,
    _ip,
    _oauth_user,
    _register,
    _secret_client,
    _tokens,
    _userinfo,
)


async def test_userinfo_without_token_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _userinfo(client)
        assert response.status_code == 401, response.text
        assert "WWW-Authenticate" in response.headers


async def test_userinfo_with_two_tokens_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _userinfo(client, "Bearer abc", "def")
        assert response.status_code == 400, response.text


async def test_userinfo_dpop_scheme_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _userinfo(client, "DPoP abc")
        assert response.status_code == 401, response.text
        assert "DPoP" in response.headers.get("WWW-Authenticate", "")


async def test_userinfo_unknown_scheme_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _userinfo(client, "Frob abc")
        assert response.status_code == 401, response.text


async def test_userinfo_bad_token_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _userinfo(client, "Bearer vamo_at_missing")
        assert response.status_code == 401, response.text


async def test_userinfo_ordinary_token_needs_openid(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        response = await _userinfo(client, f"Bearer {tokens['access_token']}")
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "invalid_scope"
        assert "Missing required scope" in response.json()["error_description"]


async def test_userinfo_openid_token_returns_sub(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        await db.db.query('UPDATE "oauthAccessToken" SET scopes = $1 WHERE token = $2', ['["openid"]', hash_oauth_token(tokens["access_token"])])
        response = await _userinfo(client, f"Bearer {tokens['access_token']}")
        assert response.status_code == 200, response.text
        assert response.json() == {"sub": actor["userId"]}


async def test_userinfo_post_body_token_needs_openid(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        response = await _userinfo(client, None, tokens["access_token"])
        assert response.status_code == 400, response.text


async def test_userinfo_token_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000"}
        bare = await client.get("/api/oauth/oauth2/userinfo", headers={**headers, "authorization": "Bearer"})
        assert bare.status_code == 401, bare.text
        blank = await client.get("/api/oauth/oauth2/userinfo", headers={**headers, "authorization": " "})
        assert blank.status_code == 401, blank.text
        no_prefix = await client.get("/api/oauth/oauth2/userinfo", headers={**headers, "authorization": "Bearer xyz"})
        assert no_prefix.status_code == 401, no_prefix.text
        await db.db.query(
            'UPDATE "oauthAccessToken" SET "expiresAt" = now() - interval \'1 hour\' WHERE token = $1', [hash_oauth_token(tokens["access_token"])]
        )
        expired = await client.get("/api/oauth/oauth2/userinfo", headers={**headers, "authorization": f"Bearer {tokens['access_token']}"})
        assert expired.status_code == 401, expired.text


async def test_userinfo_revoked_token_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000", "authorization": f"Bearer {tokens['access_token']}"}
        await db.db.query('UPDATE "oauthAccessToken" SET revoked = now() WHERE token = $1', [hash_oauth_token(tokens["access_token"])])
        revoked = await client.get("/api/oauth/oauth2/userinfo", headers=headers)
        assert revoked.status_code == 401, revoked.text


async def test_userinfo_unknown_resource_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        await db.db.query(
            'UPDATE "oauthAccessToken" SET scopes = \'["openid"]\', resources = \'["https://ghost.example.com/api"]\' WHERE token = $1',
            [hash_oauth_token(tokens["access_token"])],
        )
        headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000", "authorization": f"Bearer {tokens['access_token']}"}
        response = await client.get("/api/oauth/oauth2/userinfo", headers=headers)
        assert response.status_code == 401, response.text


async def test_userinfo_big_resources_is_401(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        many = json.dumps([f"https://x.example.com/{i}" for i in range(65)])
        await db.db.query(
            'UPDATE "oauthAccessToken" SET scopes = \'["openid"]\', resources = $1 WHERE token = $2', [many, hash_oauth_token(tokens["access_token"])]
        )
        headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000", "authorization": f"Bearer {tokens['access_token']}"}
        response = await client.get("/api/oauth/oauth2/userinfo", headers=headers)
        assert response.status_code == 401, response.text


async def test_userinfo_disabled_client_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        tokens = await _tokens(client, client_id, actor, "read")
        await db.db.query('UPDATE "oauthClient" SET disabled = true WHERE "clientId" = $1', [client_id])
        headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000", "authorization": f"Bearer {tokens['access_token']}"}
        response = await client.get("/api/oauth/oauth2/userinfo", headers=headers)
        assert response.status_code == 401, response.text


async def test_userinfo_empty_body_token_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.post(
            "/api/oauth/oauth2/userinfo",
            content=urlencode({"access_token": ""}),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        )
        assert response.status_code == 401, response.text


async def test_userinfo_form_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        await db.db.query('UPDATE "oauthAccessToken" SET scopes = $1 WHERE token = $2', ['["openid"]', hash_oauth_token(tokens["access_token"])])
        good = await client.post(
            "/api/oauth/oauth2/userinfo",
            content=urlencode({"access_token": tokens["access_token"]}),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN},
        )
        assert good.status_code == 200, good.text
        assert good.json()["sub"] == actor["userId"]
        naked = await client.post(
            "/api/oauth/oauth2/userinfo",
            content=urlencode({"access_token": "x"}),
            headers={"x-forwarded-for": _ip(), **ORIGIN},
        )
        assert naked.status_code == 415, naked.text


def test_userinfo_body_rules() -> None:

    validate_userinfo_body({})
    validate_userinfo_body({"access_token": "x"})
    with pytest.raises(OAuthError):
        validate_userinfo_body({"access_token": 5})
