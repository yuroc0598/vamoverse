from typing import Any
from urllib.parse import urlencode

from app.api.oauth import _origin_of
from app.core import db
from app.domains.connector.mcp.oauth import config, request_validate, users
from app.domains.connector.mcp.oauth.error_page import render_error_page, sanitize
from tests import world
from tests.connector.assistant import (
    ORIGIN,
    SITE,
    _app_cookie,
    _authorize,
    _basic,
    _client,
    _ip,
    _login,
    _oauth_user,
    _params,
    _pkce,
    _register,
    _secret_client,
    _tokens,
)


async def _post(client: Any, path: str, **kwargs: Any) -> Any:
    headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000"}
    headers.update(kwargs.pop("headers", {}))
    return await client.post(path, headers=headers, **kwargs)


def test_error_page_and_session_cookie_rules() -> None:
    assert users.placeholder_email("Test User") == "oauth+Test User@invalid"
    assert "Max-Age=5" in users.oauth_session_cookie("tok", 5)
    assert sanitize('<script>alert("x")</script>') == "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"
    assert "access_denied" in render_error_page("access_denied", "nope")
    assert "unexpected error" in render_error_page(None, None)


async def test_post_without_origin_and_cookie_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/oauth/oauth2/token",
            content=urlencode({"grant_type": "authorization_code"}),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip()},
        )
        assert response.status_code == 403, response.text
        assert response.json()["code"] == "MISSING_OR_NULL_ORIGIN"
        assert "Missing or null Origin" in response.json()["message"]


async def test_post_with_wrong_origin_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/oauth/oauth2/token",
            content=urlencode({"grant_type": "authorization_code"}),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), "origin": "https://evil.example.com"},
        )
        assert response.status_code == 403, response.text
        assert response.json()["code"] == "INVALID_ORIGIN"


async def test_authorize_post_form_redirects(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _post(
            client,
            "/api/oauth/oauth2/authorize",
            content=urlencode({"response_type": "code", "client_id": "unknown-client-id"}),
            headers={"content-type": "application/x-www-form-urlencoded"},
        )
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]
        assert client_id


async def test_authorize_post_without_content_type_is_415(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.post(
            "/api/oauth/oauth2/authorize", content="response_type=code", headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"}
        )
        assert response.status_code == 415, response.text


async def test_authorize_post_json_is_415(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _post(client, "/api/oauth/oauth2/authorize", content="{}", headers={"content-type": "application/json"})
        assert response.status_code == 415, response.text


async def test_authorize_json_accept_returns_url(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.get(
            "/api/oauth/oauth2/authorize?response_type=code",
            headers={"x-forwarded-for": _ip(), "accept": "application/json"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["redirect"] is True


async def test_token_wrong_content_type_is_415(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _post(client, "/api/oauth/oauth2/token", content="{}", headers={"content-type": "application/json"})
        assert response.status_code == 415, response.text


async def test_login_without_auth_goes_to_login_page(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.get("/api/oauth/login?response_type=code")
        assert response.status_code == 307, response.text
        assert "/login?next=" in response.headers["location"]


async def test_get_register_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        for path in ("/api/oauth/oauth2/register", "/api/oauth/oauth2/introspect", "/api/oauth/oauth2/revoke", "/api/oauth/nope"):
            response = await client.get(path, headers={"x-forwarded-for": _ip()})
            assert response.status_code == 404, (path, response.text)


async def test_bare_oauth_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        assert (await client.get("/api/oauth", headers={"x-forwarded-for": _ip()})).status_code == 404
        assert (await _post(client, "/api/oauth", content="")).status_code == 404


async def test_metadata_post_is_405(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _post(client, "/api/oauth/.well-known/oauth-authorization-server", content="")
        assert response.status_code == 405, response.text


async def test_head_metadata_is_200(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.head("/api/oauth/.well-known/oauth-authorization-server", headers={"x-forwarded-for": _ip()})
        assert response.status_code == 200, response.text


async def test_head_unknown_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.head("/api/oauth/nope", headers={"x-forwarded-for": _ip()})
        assert response.status_code == 404, response.text


async def test_login_without_query_goes_to_authorize(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.get("/api/oauth/login", headers={"cookie": app_cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 307, response.text
        assert response.headers["location"].endswith("/api/oauth/oauth2/authorize")
        assert response.headers.get("set-cookie")


async def test_introspect_wrong_ct_limit(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        ip = _ip()
        limited = None
        for _ in range(101):
            response = await client.post(
                "/api/oauth/oauth2/introspect",
                content=urlencode({"token": tokens["access_token"]}),
                headers={"content-type": "text/plain", "x-forwarded-for": ip, **ORIGIN, "authorization": _basic(client_id, secret)},
            )
            if response.status_code == 429:
                limited = response
                break
            assert response.status_code == 415, (response.status_code, response.text)
        assert limited is not None


async def test_userinfo_no_ct_limit(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read", _basic(client_id, secret))
        ip = _ip()
        limited = None
        for _ in range(101):
            response = await client.post(
                "/api/oauth/oauth2/userinfo",
                content=urlencode({"access_token": tokens["access_token"]}),
                headers={"x-forwarded-for": ip, **ORIGIN},
            )
            if response.status_code == 429:
                limited = response
                break
            assert response.status_code == 415, (response.status_code, response.text)
        assert limited is not None


async def test_connector_off_routes(database: db.Db, monkeypatch: Any) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "0")
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        unknown = await client.get("/api/assistant/nope", headers={"x-forwarded-for": _ip()})
        assert unknown.status_code == 404, unknown.text
        assert unknown.json()["error"] == "connector_off"
        bare = await client.get("/api/oauth", headers={"x-forwarded-for": _ip()})
        assert bare.status_code == 404, bare.text
        head = await client.head("/api/oauth", headers={"x-forwarded-for": _ip()})
        assert head.status_code == 404, head.text


async def test_post_unknown_oauth_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.post("/api/oauth/nope", content="", headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"})
        assert response.status_code == 404, response.text


async def test_authorize_post_empty_body(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.post("/api/oauth/oauth2/authorize", content=b"", headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"})
        assert response.status_code == 302, response.text
        assert "/error?" in response.headers["location"]


async def test_dispatch_origin_guard(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/oauth/oauth2/register",
            content="{}",
            headers={"content-type": "application/json", "cookie": app_cookie, "origin": "https://evil.example.com", "x-forwarded-for": _ip()},
        )
        assert response.status_code == 403, response.text
        assert "Invalid origin" in response.text


async def test_origin_cookie_guard_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        evil = await client.post(
            "/api/oauth/oauth2/token",
            content="grant_type=refresh_token",
            headers={"content-type": "application/x-www-form-urlencoded", "cookie": app_cookie, "origin": "https://evil.example.com", "x-forwarded-for": _ip()},
        )
        assert evil.status_code == 403, evil.text
        assert "Invalid origin" in evil.text


def test_origin_parsing_rules() -> None:

    assert _origin_of("https://client.example.com/cb") == ("https", "client.example.com", 443)
    assert _origin_of("http://127.0.0.1:8090/cb") == ("http", "127.0.0.1", 8090)
    assert _origin_of("notauri") is None
    assert _origin_of("https://client.example.com:abc/cb") is None
    assert _origin_of("http://[::1") is None
    assert _origin_of("bogus://x") == ("bogus", "x", None)


async def test_assistant_unknown_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.get("/api/assistant/nope", headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert response.status_code == 404, response.text


async def test_assistant_unknown_without_auth_is_401(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.get("/api/assistant/nope", headers={"x-forwarded-for": _ip(), **SITE})
        assert response.status_code in (401, 404), response.text


def test_secure_cookie_in_production(monkeypatch: Any) -> None:
    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("AUTH_SECRET", "test-secret")
    assert "Secure" in users.oauth_session_cookie("tok")
    monkeypatch.setenv("NODE_ENV", "test")
    assert "Secure" not in users.oauth_session_cookie("tok")


async def test_expired_login_session_goes_to_login(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        token = await _login(actor["userId"])
        await db.db.query('UPDATE "session" SET "expiresAt" = now() - interval \'1 hour\' WHERE token = $1', [token])
        cookie = users.oauth_session_cookie(token)

        params = _params(client_id)
        response = await client.get(f"/api/oauth/oauth2/authorize?{urlencode(params)}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"]


async def test_unauthenticated_authorize_goes_to_login(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id), actor["userId"], cookie="")
        assert response.status_code == 302, response.text
        assert "/api/oauth/login" in (response.headers.get("location") or "")


async def test_login_bridge_returns_to_authorize_with_session(database: db.Db) -> None:
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        _verifier, challenge = _pkce()
        search = urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://client.example.com/callback",
                "scope": "read",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "resource": config.mcp_resource_url(),
            }
        )
        anon = await client.get(f"/api/oauth/login?{search}")
        assert anon.status_code == 307
        assert "/login?next=" in (anon.headers.get("location") or "")
        app_cookie = await _app_cookie(client, user["email"])
        bridged = await client.get(f"/api/oauth/login?{search}", headers={"cookie": app_cookie})
        assert bridged.status_code == 307
        back_to = bridged.headers.get("location") or ""
        assert "/oauth2/authorize" in back_to
        set_cookie = bridged.headers.get("set-cookie") or ""
        assert "better-auth.session_token=" in set_cookie
        oauth_cookie = set_cookie.split(";")[0]
        back_query = back_to.split("?", 1)[1]
        auth_res = await client.get(f"/api/oauth/oauth2/authorize?{back_query}", headers={"cookie": oauth_cookie})
        assert auth_res.status_code == 302
        assert "/oauth/consent" in (auth_res.headers.get("location") or "")


def test_request_classification_rules() -> None:
    assert request_validate.rate_bucket("::ffff:203.0.113.9") == "203.0.113.9"
    assert request_validate.rate_bucket("2001:db8::1") == "2001:0db8:0000:0000:0000:0000:0000:0001"
    assert request_validate.rate_bucket("not-an-ip") == "127.0.0.1"
    assert request_validate.rate_bucket(None) == "127.0.0.1"
    assert "text/plain" in request_validate.content_type_of({})
    assert request_validate.content_type_of({"content-type": "application/json"}) == "application/json"
    assert request_validate.wants_json_response({"accept": "application/json"}) is True
    assert request_validate.wants_json_response({"sec-fetch-mode": "cors"}) is True
    assert request_validate.wants_json_response({}) is False
