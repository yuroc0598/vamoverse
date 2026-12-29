from urllib.parse import urlsplit

import pytest

from app.core import db
from tests import world
from tests.connector.assistant import (
    _authorize,
    _client,
    _ip,
    _oauth_user,
    _params,
    _register,
)
from tests.connector.web import web

__all__ = ["web"]
from app.domains.connector.mcp.oauth.authorize import _registered_match, _strip_port
from app.domains.connector.mcp.oauth.clients import _validate_post_logout_uri
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.register_validate import _exact_loopback_http, _raw_http_host


async def test_unknown_client_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _authorize(client, _params("unknown-client-id"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_unregistered_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, redirect_uri="https://evil.example.com/hook"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_missing_client_id_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        params = _params("x")
        del params["client_id"]
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_native_loopback_redirect_matches(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "Native", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        response = await _authorize(client, _params(client_id, redirect_uri="http://127.0.0.1:8090/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


async def test_request_uri_needs_client(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        cookie_response = await client.get("/api/oauth/oauth2/authorize?request_uri=https%3A%2F%2Fx.example.com%2Fr", headers={"x-forwarded-for": _ip()})
        assert cookie_response.status_code == 302, cookie_response.text
        assert "/error?" in cookie_response.headers["location"]


async def test_insecure_stored_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "Native2", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        await db.db.query('UPDATE "oauthClient" SET "redirectUris" = \'["http://example.com/bye"]\' WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id, redirect_uri="http://example.com/bye"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "invalid_request" in urlsplit(response.headers["location"]).query


async def test_ipv6_loopback_redirect_matches(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "Native6", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        await db.db.query('UPDATE "oauthClient" SET "redirectUris" = \'["https://[::1]:8090/callback"]\' WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id, redirect_uri="https://[::1]:8090/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


async def test_bad_port_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, redirect_uri="https://client.example.com:abc/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_malformed_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, redirect_uri="http://[::1"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_javascript_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, redirect_uri="javascript:alert(1)"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_disabled_client_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await db.db.query('UPDATE "oauthClient" SET disabled = true WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id), actor["userId"])
        assert response.status_code == 302, response.text
        assert "client_disabled" in urlsplit(response.headers["location"]).query


async def test_missing_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id)
        del params["redirect_uri"]
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "invalid_redirect" in urlsplit(response.headers["location"]).query


async def test_refresh_only_client_cannot_authorize(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await db.db.query('UPDATE "oauthClient" SET "grantTypes" = \'["refresh_token"]\' WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id), actor["userId"])
        assert response.status_code == 302, response.text
        assert "unauthorized_client" in urlsplit(response.headers["location"]).query


async def test_fragment_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id, redirect_uri="https://client.example.com/cb#frag")
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]
        assert "fragment" in response.headers["location"]


async def test_stripped_port_match(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "Strip", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        response = await _authorize(client, _params(client_id, redirect_uri="http://127.0.0.1:9090/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


def test_redirect_host_matching_rules() -> None:

    assert _strip_port("http://127.0.0.1:8090") == "http://127.0.0.1"
    assert _strip_port("http://[::1]:abc/cb") is None
    assert _strip_port("http://[::1]:8090/cb") == "http://[::1]/cb"
    assert _strip_port("http://[::1]/cb") == "http://[::1]/cb"
    assert _strip_port("http://127.0.0.1/cb") is None
    assert _registered_match(["https://client.example.com/cb"], "https://client.example.com/cb#frag", False) is False
    assert _registered_match(["https://client.example.com/cb"], "http://[::1", False) is False
    assert _registered_match(["https://client.example.com/cb"], "https://client.example.com/cb", False) is True


async def test_stored_garbage_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "Garbage", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        await db.db.query('UPDATE "oauthClient" SET "redirectUris" = \'["http://[::1"]\' WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id, redirect_uri="http://127.0.0.1:8090/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_bad_port_request_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["http://127.0.0.1:8090/callback"], "client_name": "BadPort", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        response = await _authorize(client, _params(client_id, redirect_uri="http://127.0.0.1:abc/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_credentialed_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await db.db.query('UPDATE "oauthClient" SET "redirectUris" = \'["https://client.example.com/callback"]\' WHERE "clientId" = $1', [client_id])
        response = await _authorize(client, _params(client_id, redirect_uri="https://user@client.example.com/callback"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_unsafe_redirect_shows_error_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        created = await client.post(
            "/api/oauth/oauth2/register",
            headers={"x-forwarded-for": _ip()},
            json={"redirect_uris": ["https://client.example.com/callback"], "client_name": "Unsafe", "token_endpoint_auth_method": "none"},
        )
        assert created.status_code == 201, created.text
        client_id = created.json()["client_id"]
        await db.db.query('UPDATE "oauthClient" SET "redirectUris" = \'["https://user@example.com/cb"]\' WHERE "clientId" = $1', [client_id])
        params = _params(client_id, redirect_uri="https://user@example.com/cb", request="unsupported")
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


def test_post_logout_uri_rules() -> None:

    with pytest.raises(OAuthError, match="absolute URI"):
        _validate_post_logout_uri("http://[::1/cb")
    with pytest.raises(OAuthError, match="absolute URI"):
        _validate_post_logout_uri("https://user@example.com/cb")
    _validate_post_logout_uri("https://client.example.com/cb")


def test_raw_host_parsing_rules() -> None:

    assert _raw_http_host("http://[::1]:8090/cb") == "[::1]"
    assert _raw_http_host("http://127.0.0.1:8090/cb") == "127.0.0.1"
    assert _raw_http_host("https://client.example.com/cb") is None
    assert _exact_loopback_http("http://[::1]:8090/cb") is True
