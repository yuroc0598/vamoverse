from urllib.parse import urlencode

from app.core import db
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from tests import world
from tests.connector.assistant import (
    ORIGIN,
    _basic,
    _client,
    _exchange,
    _ip,
    _oauth_user,
    _register,
    _secret_client,
    _tokens,
)


async def test_refresh_reuse_kills_grant_and_expired_token_fails(database: db.Db) -> None:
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


async def test_refresh_needs_token(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        response = await _exchange(client, {"grant_type": "refresh_token", "client_id": client_id}, _basic(client_id, secret))
        assert response.status_code == 400, response.text


async def test_refresh_reuse_kills_family(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        rotated = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert rotated.status_code == 200, rotated.text
        replay = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert replay.status_code == 200, replay.text
        assert replay.json()["refresh_token"] == rotated.json()["refresh_token"]
        await db.db.query(
            'UPDATE "oauthRefreshToken" SET "rotationReplayExpiresAt" = now() - interval \'1 hour\' WHERE token = $1',
            [hash_oauth_token(tokens["refresh_token"])],
        )
        late = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert late.status_code == 400, late.text
        dead = await _exchange(
            client,
            {"grant_type": "refresh_token", "refresh_token": rotated.json()["refresh_token"], "client_id": client_id},
            _basic(client_id, secret),
        )
        assert dead.status_code == 400, dead.text


async def test_refresh_for_minor_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query(
            "UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL", [actor["userId"]]
        )
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "access_denied"


async def test_refresh_without_prefix_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        response = await _exchange(client, {"grant_type": "refresh_token", "refresh_token": "xyz", "client_id": client_id}, _basic(client_id, secret))
        assert response.status_code == 400, response.text


async def test_refresh_ghost_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        response = await _exchange(client, {"grant_type": "refresh_token", "refresh_token": "vamo_rt_ghost", "client_id": client_id}, _basic(client_id, secret))
        assert response.status_code == 400, response.text
        assert "session not found" in response.text


async def test_refresh_for_other_client_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, first_secret = await _secret_client(client)
        second_id, second_secret = await _secret_client(client)
        tokens = await _tokens(client, first_id, actor, "read write offline_access", _basic(first_id, first_secret))
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": second_id}, _basic(second_id, second_secret)
        )
        assert response.status_code == 400, response.text


async def test_expired_refresh_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query(
            'UPDATE "oauthRefreshToken" SET "expiresAt" = now() - interval \'1 hour\' WHERE token = $1', [hash_oauth_token(tokens["refresh_token"])]
        )
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert response.status_code == 400, response.text


async def test_refresh_with_bad_resource_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _exchange(
            client,
            {
                "grant_type": "refresh_token",
                "refresh_token": tokens["refresh_token"],
                "client_id": client_id,
                "resource": config.mcp_resource_url() + "/other",
            },
            _basic(client_id, secret),
        )
        assert response.status_code == 400, response.text


async def test_refresh_with_bad_scope_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _exchange(
            client,
            {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id, "scope": "admin"},
            _basic(client_id, secret),
        )
        assert response.status_code == 400, response.text


async def test_refresh_replay_with_other_scope_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        rotated = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert rotated.status_code == 200, rotated.text
        replay = await _exchange(
            client,
            {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id, "scope": "read"},
            _basic(client_id, secret),
        )
        assert replay.status_code == 400, replay.text


async def test_refresh_needs_client_id(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        form = {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"]}
        response = await _exchange(client, form, None)
        assert response.status_code == 400, response.text
        assert "client_id" in response.text


async def test_refresh_with_dead_session_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        await db.db.query('UPDATE "oauthRefreshToken" SET scopes = \'["read"]\' WHERE token = $1', [hash_oauth_token(tokens["refresh_token"])])
        await db.db.query('DELETE FROM "session" WHERE "userId" = $1', [actor["userId"]])
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, secret)
        )
        assert response.status_code == 400, response.text


async def test_revoke_revoked_refresh_invalidates_family(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN, "authorization": _basic(client_id, secret)}
        first = await client.post("/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"]}), headers=headers)
        assert first.status_code == 200, first.text
        second = await client.post("/api/oauth/oauth2/revoke", content=urlencode({"token": tokens["refresh_token"]}), headers=headers)
        assert second.status_code == 400, second.text
        headers2 = dict(headers)
        probe = await client.post("/api/oauth/oauth2/introspect", content=urlencode({"token": tokens["access_token"]}), headers=headers2)
        assert probe.json() == {"active": False}
