from urllib.parse import urlencode

import pytest

from app.core import db
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.token_info import revoke_token
from tests import world
from tests.connector.assistant import (
    ORIGIN,
    _basic,
    _client,
    _introspect,
    _ip,
    _oauth_user,
    _register,
    _revoke,
    _secret_client,
    _tokens,
)


async def test_revoke_access_token_kills_it(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        revoked = await _revoke(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert revoked.status_code == 200, revoked.text
        again = await _introspect(client, {"token": tokens["access_token"]}, _basic(client_id, secret))
        assert again.json() == {"active": False}


async def test_revoke_refresh_token_kills_it(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        revoked = await _revoke(client, {"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}, _basic(client_id, secret))
        assert revoked.status_code == 200, revoked.text
        again = await _introspect(client, {"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}, _basic(client_id, secret))
        assert again.json() == {"active": False}


async def test_revoke_unknown_token_fails(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        response = await _revoke(client, {"token": "vamo_at_missing"}, _basic(client_id, secret))
        assert response.status_code == 400, response.text


async def test_revoke_other_client_token_is_silent(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, _ = await _register(client)
        second_id, second_secret = await _secret_client(client)
        assert second_secret is not None
        first_tokens = await _tokens(client, first_id, actor, "read")
        response = await _revoke(client, {"token": first_tokens["access_token"]}, _basic(second_id, second_secret))
        assert response.status_code == 200, response.text
        headers = {"x-forwarded-for": _ip(), "authorization": f"Bearer {first_tokens['access_token']}", **ORIGIN}
        probe = await client.get("/api/oauth/oauth2/userinfo", headers=headers)
        assert probe.status_code == 400, probe.text


async def test_revoke_needs_token(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        assert secret is not None
        response = await _revoke(client, {}, _basic(client_id, secret))
        assert response.status_code == 400, response.text


async def test_revoke_cross_token_types(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        headers = {
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": _ip(),
            "origin": "http://localhost:3000",
            "authorization": _basic(client_id, secret),
        }
        access_as_refresh = await client.post(
            "/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["access_token"], "token_type_hint": "refresh_token"}), headers=headers
        )
        assert access_as_refresh.status_code == 400, access_as_refresh.text
        refresh_as_access = await client.post(
            "/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"], "token_type_hint": "access_token"}), headers=headers
        )
        assert refresh_as_access.status_code == 400, refresh_as_access.text


async def test_revoke_unknown_access_token_is_400(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        headers = {
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": _ip(),
            "origin": "http://localhost:3000",
            "authorization": _basic(client_id, secret),
        }
        response = await client.post(
            "/api/oauth/oauth2/revoke", content=urlencode({"token": "vamo_at_ghost", "token_type_hint": "access_token"}), headers=headers
        )
        assert response.status_code == 400, response.text


async def test_revoke_needs_credentials(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN}
        response = await client.post("/api/oauth/oauth2/revoke", content=urlencode({"token": "vamo_at_x"}), headers=headers)
        assert response.status_code == 401, response.text


async def test_revoke_other_client_refresh_is_silent(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, first_secret = await _secret_client(client)
        second_id, second_secret = await _secret_client(client)
        tokens = await _tokens(client, first_id, actor, "read write offline_access", _basic(first_id, first_secret))
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(second_id, second_secret)}
        response = await client.post("/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"]}), headers=headers)
        assert response.status_code == 200, response.text


async def test_revoke_refresh_unknown_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        response = await client.post(
            "/api/oauth/oauth2/revoke",
            content=urlencode({"token": "vamo_rt_ghost", "token_type_hint": "refresh_token"}),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(client_id, secret)},
        )
        assert response.status_code == 400, response.text
        assert "token not found" in response.text


async def test_revoke_revoked_other_client_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        other_id, other_secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(client_id, secret)}
        first = await client.post("/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"]}), headers=headers)
        assert first.status_code == 200, first.text
        headers2 = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(other_id, other_secret)}
        second = await client.post(
            "/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"], "token_type_hint": "refresh_token"}), headers=headers2
        )
        assert second.status_code == 400, second.text
        assert "refresh token revoked" in second.text


async def test_revoke_missing_token_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        with pytest.raises(OAuthError, match="missing a required token"):
            await revoke_token(db.db, {}, _basic(client_id, secret), "203.0.113.9")
