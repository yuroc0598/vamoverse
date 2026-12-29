from urllib.parse import urlencode, urlsplit

from app.core import db, settings
from app.domains.connector.mcp.oauth import config, users
from tests import world
from tests.connector.assistant import (
    _app_cookie,
    _client,
    _dcr_json,
    _exchange,
    _form,
    _full_code,
    _good,
    _ip,
    _login,
    _oauth_user,
    _params,
    _pkce,
    _register,
    _seed_resource,
)


async def test_second_resource_needs_link(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        query = urlencode(_params(client_id)) + "&" + urlencode({"resource": "https://other.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "invalid_target" in urlsplit(response.headers["location"]).query


async def test_linked_resource_authorize_is_ok(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await _seed_resource("https://linked.example.com/api", None, False)
        await db.db.query(
            'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING',
            ["ocr1", client_id, "https://linked.example.com/api"],
        )
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode({"resource": "https://linked.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


async def test_disabled_resource_flag_is_not_enforced(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await _seed_resource("https://off.example.com/api", None, True)
        await db.db.query(
            'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING',
            ["ocr3", client_id, "https://off.example.com/api"],
        )
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode({"resource": "https://off.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


async def test_unlinked_resource_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await _seed_resource("https://lonely.example.com/api", None, False)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode({"resource": "https://lonely.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "not+linked" in urlsplit(response.headers["location"]).query


async def test_scope_limited_resource_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await _seed_resource("https://scoped.example.com/api", '["write"]', False)
        await db.db.query(
            'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING',
            ["ocr2", client_id, "https://scoped.example.com/api"],
        )
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode({"resource": "https://scoped.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "invalid_scope" in urlsplit(response.headers["location"]).query


async def test_userinfo_resource_is_skipped(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode({"resource": f"{settings.app_url()}/oauth2/userinfo"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "error=" not in urlsplit(response.headers["location"]).query, response.headers["location"]


async def test_resource_scope_intersection(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        await _seed_resource("https://both.example.com/api", '["read", "write"]', False)
        await db.db.query(
            'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING',
            ["ocr3", client_id, "https://both.example.com/api"],
        )
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        params = _params(client_id, scope="read write")
        query = urlencode(params) + "&" + urlencode({"resource": "https://both.example.com/api"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "error=" not in urlsplit(response.headers["location"]).query, response.headers["location"]


async def test_dcr_issuer_resource_is_ok(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(resources=[config.mcp_resource_url()]))
        assert response.status_code == 201, response.text


async def test_token_refuses_unbound_resource(database: db.Db) -> None:
    user = await _oauth_user(await world.player())
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, user["email"])

        cookie = users.oauth_session_cookie(await _login(user["userId"]))
        _verifier, challenge = _pkce()
        query = urlencode(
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
        authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert authorized.status_code == 302
        oauth_query = authorized.headers["location"].split("?", 1)[1]
        approved = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
            headers={"cookie": f"{app_cookie}; {cookie}", "x-forwarded-for": _ip(), "Sec-Fetch-Site": "same-origin"},
        )
        assert approved.status_code == 200, approved.text
        code = approved.json()["data"]["url"].split("code=")[1].split("&")[0]
        token_res = await client.post(
            "/api/oauth/oauth2/token",
            content=urlencode(
                {
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": "https://client.example.com/callback",
                    "client_id": client_id,
                    "code_verifier": _verifier,
                    "resource": "https://other.example.com/api/mcp",
                }
            ),
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        )
        assert token_res.status_code == 400
        assert "invalid_target" in token_res.text or "invalid_grant" in token_res.text


async def test_extra_resource_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        form = _form(client_id, code, verifier, {"resource": config.mcp_resource_url() + "/other"})
        response = await _exchange(client, form)
        assert response.status_code == 400, response.text


async def test_second_malformed_resource_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))

        query = urlencode(_params(client_id)) + "&" + urlencode({"resource": "not a uri"})
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        location = urlsplit(response.headers["location"])
        assert "error=invalid_request" in location.query
        assert "resource" in location.query


async def test_second_bad_resource_is_indexed(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id)
        query = urlencode(params) + "&" + urlencode([("resource", "https://ok.example.com/x"), ("resource", "javascript:alert(1)")])
        response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "resource%5B" in urlsplit(response.headers["location"]).query
