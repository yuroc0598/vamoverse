import json
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest

from app.core import db, settings
from app.domains.connector.mcp.oauth import config, users
from app.domains.connector.mcp.oauth.authorize_validate import _parse_claims_object, filter_claims_request, requested_userinfo_claims
from app.domains.connector.mcp.oauth.consent import approve_assistant_consent
from tests import world
from tests.connector.assistant import (
    SITE,
    _app_cookie,
    _authorize,
    _client,
    _ip,
    _login,
    _oauth_user,
    _params,
    _pkce,
    _register,
)


async def test_approve_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        authorized = await _authorize(client, _params(client_id), actor["userId"])
        assert authorized.status_code == 302, authorized.text
        oauth_query = urlsplit(authorized.headers["location"]).query
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        headers = {"cookie": f"{app_cookie}; {cookie}", "x-forwarded-for": _ip(), **SITE}
        scoped = await client.post(
            "/api/assistant/consent", json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve", "scope": "read"}, headers=headers
        )
        assert scoped.status_code == 200, scoped.text
        assert "code" in parse_qs(urlsplit(scoped.json()["data"]["url"]).query)
        string_claims = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve", "claims": json.dumps({"userinfo": {"email": None}})},
            headers=headers,
        )
        assert string_claims.status_code == 200, string_claims.text
        assert "code" in parse_qs(urlsplit(string_claims.json()["data"]["url"]).query)
        bad_shape = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve", "claims": {"userinfo": ["email"]}},
            headers=headers,
        )
        assert bad_shape.status_code == 200, bad_shape.text
        stored = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve", "claims": {"userinfo": {"email": None}}},
            headers=headers,
        )
        assert stored.status_code == 200, stored.text
        code = parse_qs(urlsplit(stored.json()["data"]["url"]).query)["code"][0]
        assert code


async def test_consent_action_without_query(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        headers = {"cookie": f"{app_cookie}; {cookie}", "x-forwarded-for": _ip(), **SITE}
        approved = await client.post("/api/assistant/consent", json={"clientId": client_id, "action": "approve", "scope": "read"}, headers=headers)
        assert approved.status_code == 400, approved.text
        denied = await client.post("/api/assistant/consent", json={"clientId": client_id, "action": "deny"}, headers=headers)
        assert denied.status_code == 400, denied.text


async def test_consent_preview_lists_client(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.get(
            f"/api/assistant/consent?client_id={client_id}",
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE},
        )
        assert response.status_code == 200, response.text
        assert response.json()["data"]["clientId"] == client_id


async def test_second_authorize_skips_consent(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        authorized = await _authorize(client, _params(client_id), actor["userId"])
        assert authorized.status_code == 302, authorized.text
        oauth_query = urlsplit(authorized.headers["location"]).query
        approved = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
            headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), "Sec-Fetch-Site": "same-origin"},
        )
        assert approved.status_code == 200, approved.text
        assert config.mcp_resource_url()
        again = await _authorize(client, _params(client_id), actor["userId"])
        assert again.status_code == 302, again.text
        assert "code" in parse_qs(urlsplit(again.headers["location"]).query)


async def test_consent_unknown_client_refused(database: db.Db) -> None:

    user = await _oauth_user(await world.player())
    cookie = users.oauth_session_cookie(await _login(user["userId"]))
    with pytest.raises(Exception) as refused:
        await approve_assistant_consent(db.db, user["userId"], {"clientId": "ghost-client", "oauthQuery": "state=x"}, cookie)
    assert getattr(refused.value, "code", None) == "bad_request" or "invalid_client" in str(refused.value)


async def test_consent_cross_site_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/assistant/consent",
            json={"clientId": "x", "action": "approve"},
            headers={"cookie": app_cookie, "x-forwarded-for": _ip()},
        )
        assert response.status_code == 403, response.text


async def test_consent_bad_action_is_400(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/assistant/consent",
            json={"clientId": "x", "action": "maybe"},
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE},
        )
        assert response.status_code == 400, response.text


async def test_consent_bad_json_is_400(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/assistant/consent",
            content="{nope",
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE, "content-type": "application/json"},
        )
        assert response.status_code == 400, response.text


async def test_consent_deny_returns_url(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])

        _verifier, challenge = _pkce()
        params = urlencode(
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
        oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        authorized = await client.get(f"/api/oauth/oauth2/authorize?{params}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
        assert authorized.status_code == 302, authorized.text

        oauth_query = urlsplit(authorized.headers["location"]).query
        response = await client.post(
            "/api/assistant/consent",
            json={"clientId": client_id, "oauthQuery": oauth_query, "action": "deny"},
            headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
        )
        assert response.status_code == 200, response.text
        assert "error=access_denied" in response.json()["data"]["url"]


async def test_consent_preview_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        missing = await client.get("/api/assistant/consent", headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert missing.status_code == 400, missing.text
    async with await _client() as naked_client:
        naked = await naked_client.get("/api/assistant/consent?client_id=x", headers={"x-forwarded-for": _ip(), **SITE})
        assert naked.status_code == 401, naked.text


async def test_consent_act_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
    async with await _client() as naked_client:
        naked = await naked_client.post("/api/assistant/consent", json={"clientId": "x", "action": "approve"}, headers={"x-forwarded-for": _ip(), **SITE})
        assert naked.status_code == 401, naked.text
        evil = await naked_client.post(
            "/api/assistant/consent",
            json={"clientId": "x", "action": "approve"},
            headers={"x-forwarded-for": _ip(), "origin": "https://evil.example.com"},
        )
        assert evil.status_code == 403, evil.text
        assert "Cross-site request blocked" in evil.text
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        listed = await client.post("/api/assistant/consent", json=[1, 2], headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert listed.status_code == 400, listed.text
        noclient = await client.post("/api/assistant/consent", json={"action": "approve"}, headers={"cookie": app_cookie, "x-forwarded-for": _ip(), **SITE})
        assert noclient.status_code == 400, noclient.text


async def test_internal_consent_page_lists_client(database: db.Db) -> None:

    settings.override({"INTERNAL_SECRET": "between-us"})
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        headers = {"cookie": app_cookie, "x-forwarded-for": _ip(), "x-vamo-internal-key": "between-us"}
        response = await client.post("/api/internal/oauth/consent", json={"clientId": client_id}, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["data"]["client"]["clientId"] == client_id
        names = await client.post("/api/internal/oauth/clients", json={"ids": [client_id, "ghost"]}, headers=headers)
        assert names.status_code == 200, names.text
        assert names.json()["data"][client_id]["clientName"] is not None
        assert names.json()["data"]["ghost"] is None


async def test_internal_consent_with_query(database: db.Db) -> None:

    settings.override({"INTERNAL_SECRET": "between-us"})
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        app_cookie = await _app_cookie(client, actor["email"])
        headers = {"cookie": app_cookie, "x-forwarded-for": _ip(), "x-vamo-internal-key": "between-us"}
        oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        asked = urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://client.example.com/callback",
                "scope": "read",
            }
        )
        authorized = await client.get(
            f"/api/oauth/oauth2/authorize?{asked}",
            headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()},
        )
        assert authorized.status_code == 302, authorized.text

        response = await client.post(
            "/api/internal/oauth/consent", json={"clientId": client_id, "oauthQuery": urlsplit(authorized.headers["location"]).query}, headers=headers
        )
        assert response.status_code == 200, response.text
        assert response.json()["data"]["client"]["clientId"] == client_id


async def test_internal_consent_unknown_client(database: db.Db) -> None:

    settings.override({"INTERNAL_SECRET": "between-us"})
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.post(
            "/api/internal/oauth/consent",
            json={"clientId": "ghost-client"},
            headers={"cookie": app_cookie, "x-forwarded-for": _ip(), "x-vamo-internal-key": "between-us"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["data"] is None


async def test_consent_unknown_client_is_404(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        app_cookie = await _app_cookie(client, actor["email"])
        response = await client.get(
            "/api/assistant/consent?client_id=ghost-client", headers={"cookie": app_cookie, "x-forwarded-for": _ip(), "Sec-Fetch-Site": "same-origin"}
        )
        assert response.status_code == 400, response.text
        assert "Unknown assistant client" in response.text


async def test_bad_session_cookie_goes_to_login(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)

        _verifier, challenge = _pkce()
        params = urlencode(
            {
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://client.example.com/callback",
                "scope": "read",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        response = await client.get(
            f"/api/oauth/oauth2/authorize?{params}",
            headers={"cookie": "better-auth.session_token=bogus.sig", "x-forwarded-for": _ip()},
        )
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"]


async def test_login_cookie_tampered_signature(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        name, _, value = cookie.partition("=")
        token, _, _ = value.rpartition(".")
        bad = f"{name}={token}.{'A' * 44}"
        response = await client.get("/api/oauth/oauth2/authorize?" + urlencode(_params(client_id)), headers={"cookie": bad, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"]
        empty = f"{name}=."
        response = await client.get("/api/oauth/oauth2/authorize?" + urlencode(_params(client_id)), headers={"cookie": empty, "x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"]


def test_claims_parsing_rules() -> None:

    assert _parse_claims_object("not json") is None
    assert _parse_claims_object(5) is None
    assert _parse_claims_object(None) is None
    assert _parse_claims_object({"a": 1}) == {"a": 1}
    assert filter_claims_request({"userinfo": 5}, []) is None
    assert filter_claims_request({"userinfo": {"email": None}, "id_token": {"a": 1}}, ["email"]) == {
        "userinfo": {"email": None},
        "id_token": {"a": 1},
    }
    assert filter_claims_request({"id_token": {"a": 1}}, []) == {"id_token": {"a": 1}}
    assert filter_claims_request({}, []) is None
    assert filter_claims_request("not json", []) is None


def test_no_claims_without_supported_list() -> None:

    assert requested_userinfo_claims({"userinfo": {"email": None, "name": None}}, None) == ["email", "name"]
    assert requested_userinfo_claims({"userinfo": {"email": None}}, []) == []
    assert requested_userinfo_claims(None, []) == []
