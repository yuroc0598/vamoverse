from typing import Any
from urllib.parse import urlencode, urlsplit

import pytest

from app.core import db
from app.domains.connector.mcp.oauth import users
from tests import world
from tests.connector.assistant import (
    _authorize,
    _client,
    _ip,
    _login,
    _oauth_user,
    _params,
    _register,
)

__all__ = []
import json

from app.domains.connector.mcp.oauth import request_validate
from app.domains.connector.mcp.oauth.authorize_validate import (
    _parseable,
    _resource_message,
    js_number,
)
from app.domains.connector.mcp.oauth.cimd_validate import is_native_redirect
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.register_validate import validate_client_redirect_uri, validate_jwks_uri
from app.domains.connector.mcp.oauth.request_validate import check_redirect_syntax, check_resource_syntax


async def test_max_age_values(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        refused = await _authorize(client, _params(client_id, max_age="soon"), actor["userId"])
        assert refused.status_code == 302, refused.text
        assert "max_age" in urlsplit(refused.headers["location"]).query
        accepted = await _authorize(client, _params(client_id, max_age="3600"), actor["userId"])
        assert accepted.status_code == 302, accepted.text
        assert "/oauth/consent" in accepted.headers["location"]
        floats = await _authorize(client, _params(client_id, max_age="1.5"), actor["userId"])
        assert floats.status_code == 302, floats.text
        assert "max_age" in urlsplit(floats.headers["location"]).query
        hexed = await _authorize(client, _params(client_id, max_age="0x10"), actor["userId"])
        assert hexed.status_code == 302, hexed.text
        assert "/login" in hexed.headers["location"] or "/oauth/consent" in hexed.headers["location"]
        for blank in (" ", "   "):
            response = await _authorize(client, _params(client_id, max_age=blank), actor["userId"])
            assert response.status_code == 302, (blank, response.text)
            assert "max_age" in urlsplit(response.headers["location"]).query


async def test_prompt_values(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        naked = await _authorize(client, _params(client_id, prompt="none"), actor["userId"], cookie="")
        assert naked.status_code == 302, naked.text
        assert "login_required" in urlsplit(naked.headers["location"]).query
        both = await _authorize(client, _params(client_id, prompt="none consent"), actor["userId"])
        assert both.status_code == 302, both.text
        assert "invalid_request" in urlsplit(both.headers["location"]).query
        account = await _authorize(client, _params(client_id, prompt="select_account"), actor["userId"])
        assert account.status_code == 302, account.text
        assert "unsupported_prompt" in urlsplit(account.headers["location"]).query
        empty = await _authorize(client, _params(client_id, prompt="  "), actor["userId"])
        assert empty.status_code == 302, empty.text
        assert "prompt" in urlsplit(empty.headers["location"]).query
        bogus = await _authorize(client, _params(client_id, prompt="bogus"), actor["userId"])
        assert bogus.status_code == 302, bogus.text
        assert "unsupported" in urlsplit(bogus.headers["location"]).query


async def test_duplicated_params_are_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        cases = [
            ("scope=read", "invalid_request"),
            ("response_type=code", "response_type"),
            ("redirect_uri=https%3A%2F%2Fclient.example.com%2Fcallback", "redirect_uri"),
            (f"client_id={client_id}", "client_id"),
            ("max_age=10", "max_age"),
            ("prompt=login", "prompt"),
            ("code_challenge_method=S256", "code_challenge_method"),
            ("claims=%7B%7D", "claims"),
            ("dpop_jkt=" + "a" * 43, "dpop_jkt"),
        ]
        for extra, needle in cases:
            query = urlencode(_params(client_id)) + "&" + extra
            response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
            assert response.status_code == 302, (extra, response.text)
            assert needle in urlsplit(response.headers["location"]).query, (extra, response.headers["location"])


async def test_response_mode_errors(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        fragment = await _authorize(client, _params(client_id, response_mode="fragment", request="unsupported"), actor["userId"])
        assert fragment.status_code == 302, fragment.text
        assert "request_not_supported" in urlsplit(fragment.headers["location"]).fragment
        token = await _authorize(client, _params(client_id, response_type="token", request="unsupported"), actor["userId"])
        assert token.status_code == 302, token.text
        assert "request_not_supported" in urlsplit(token.headers["location"]).fragment
        query = await _authorize(client, _params(client_id, scope="nope", response_mode="query"), actor["userId"])
        assert query.status_code == 302, query.text
        assert "invalid_scope" in urlsplit(query.headers["location"]).query
        requested = await _authorize(client, _params(client_id, response_mode="query", request="unsupported"), actor["userId"])
        assert requested.status_code == 302, requested.text
        location = urlsplit(requested.headers["location"])
        assert location.query and not location.fragment, requested.headers["location"]
        assert "request_not_supported" in location.query


async def test_pkce_params(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client, "PkceApp", "client_secret_basic")
        params = _params(client_id)
        del params["code_challenge_method"]
        missing = await _authorize(client, params, actor["userId"])
        assert missing.status_code == 302, missing.text
        assert "pkce" in urlsplit(missing.headers["location"]).query
        plain = await _authorize(client, _params(client_id, code_challenge_method="plain"), actor["userId"])
        assert plain.status_code == 302, plain.text
        assert "S256" in urlsplit(plain.headers["location"]).query
        offline = _params(client_id, scope="read offline_access")
        offline.pop("code_challenge")
        offline.pop("code_challenge_method")
        nonce = await _authorize(client, offline, actor["userId"])
        assert nonce.status_code == 302, nonce.text
        assert "nonce" in urlsplit(nonce.headers["location"]).query


async def test_token_response_type_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, response_type="token"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "unsupported_response_type" in urlsplit(response.headers["location"]).fragment


async def test_scope_values(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        wide = await _authorize(client, _params(client_id, scope="read admin"), actor["userId"])
        assert wide.status_code == 302, wide.text
        assert wide.headers["location"].startswith("https://client.example.com/callback"), wide.headers["location"]
        assert "invalid_scope" in urlsplit(wide.headers["location"]).query
        bogus = await _authorize(client, _params(client_id, scope="bogus_scope_xyz"), actor["userId"])
        assert bogus.status_code == 302, bogus.text
        assert "invalid_scope" in urlsplit(bogus.headers["location"]).query


async def test_client_id_values(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id)
        del params["client_id"]
        missing = await _authorize(client, params, actor["userId"])
        assert missing.status_code == 302, missing.text
        assert "/error?" in missing.headers["location"]
        params = _params(client_id)
        params["client_id"] = ""
        empty = await _authorize(client, params, actor["userId"])
        assert empty.status_code == 302, empty.text
        assert "/error?" in empty.headers["location"]


async def test_resource_syntax_values(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        cookie = users.oauth_session_cookie(await _login(actor["userId"]))
        bad = await _authorize(client, _params(client_id, resource="not a uri"), actor["userId"])
        assert bad.status_code == 302, bad.text
        assert "invalid_request" in urlsplit(bad.headers["location"]).query
        query = urlencode(_params(client_id)) + "&" + urlencode({"resource": "not a uri"})
        second = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": cookie, "x-forwarded-for": _ip()})
        assert second.status_code == 302, second.text
        location = urlsplit(second.headers["location"])
        assert "error=invalid_request" in location.query
        assert "resource" in location.query
        indexed = urlencode(_params(client_id)) + "&" + urlencode([("resource", "https://ok.example.com/x"), ("resource", "javascript:alert(1)")])
        response = await client.get(f"/api/oauth/oauth2/authorize?{indexed}", headers={"x-forwarded-for": _ip()})
        assert response.status_code == 302, response.text
        assert "resource%5B" in urlsplit(response.headers["location"]).query


async def test_claims_without_openid_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id, claims=json.dumps({"userinfo": {"email": None}}))
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "invalid_request" in urlsplit(response.headers["location"]).query
        assert "openid" in urlsplit(response.headers["location"]).query


async def test_unknown_query_key_survives_to_login(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, custom_key="kept"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "custom_key=kept" in response.headers["location"]


async def test_request_object_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id, request="unsupported")
        del params["scope"]
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "request_not_supported" in urlsplit(response.headers["location"]).query
        assert "request+object+not+supported" in urlsplit(response.headers["location"]).query


async def test_request_uri_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id, request_uri="https://x.example.com/r")
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "request_uri_not_supported" in urlsplit(response.headers["location"]).query


async def test_request_with_request_uri_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id, request="x", request_uri="https://x.example.com/r")
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "request_uri" in urlsplit(response.headers["location"]).query


async def test_missing_response_type_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id)
        del params["response_type"]
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "response_type" in urlsplit(response.headers["location"]).query


async def test_bad_dpop_key_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        response = await _authorize(client, _params(client_id, dpop_jkt="short"), actor["userId"])
        assert response.status_code == 302, response.text
        assert "dpop_jkt" in urlsplit(response.headers["location"]).query


async def test_offline_needs_pkce_message(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client, "OffApp", "client_secret_basic")
        params = _params(client_id, scope="read offline_access")
        params.pop("code_challenge")
        params.pop("code_challenge_method")
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "nonce" in urlsplit(response.headers["location"]).query


async def test_dup_string_params_are_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        for key, bad in (("prompt", "none"), ("max_age", "10"), ("claims", "{}"), ("dpop_jkt", "abc")):
            params = _params(client_id)
            params.pop(key, None)
            query = urlencode(params) + "&" + urlencode([(key, bad), (key, "second")])
            response = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"x-forwarded-for": _ip()})
            assert response.status_code == 302, (key, response.text)


async def test_authorize_without_scope_uses_defaults(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        params = _params(client_id)
        del params["scope"]
        response = await _authorize(client, params, actor["userId"])
        assert response.status_code == 302, response.text
        assert "/login" in response.headers["location"] or "/oauth/consent" in response.headers["location"]


def test_authorize_query_syntax_rules(monkeypatch: Any) -> None:
    monkeypatch.setenv("NODE_ENV", "production")
    assert _parseable("https://client.example.com/cb") is True
    assert _parseable("notauri") is False
    assert _parseable("http://[::1") is False
    assert _parseable("https://exa mple.com/cb") is False
    assert js_number("0x10") == 16.0
    assert js_number("0b11") == 3.0
    assert js_number("0o17") == 15.0
    assert js_number("1.5") == 1.5
    assert js_number("") is None
    assert js_number("soon") is None
    assert _resource_message("notauri") == "Check this field."
    assert _resource_message("http://[::1") == "Check this field."
    assert _resource_message("javascript:alert(1)") == "resource cannot use javascript:, data:, or vbscript: scheme"
    assert _resource_message("https://other.example.com/api#frag") == "resource must not contain a fragment"
    assert _resource_message("https://other.example.com/api") is None
    assert request_validate.rate_bucket(None, shared=True) == "no-trusted-ip"
    with pytest.raises(OAuthError):
        request_validate.validate_token_body({"grant_type": "x", "client_secret": 5})
    with pytest.raises(OAuthError):
        request_validate.validate_token_body({"grant_type": "x", "redirect_uri": 5})
    with pytest.raises(OAuthError):
        request_validate.validate_token_body({"grant_type": "x", "resource": 5})
    with pytest.raises(OAuthError):
        request_validate.validate_token_body({"grant_type": "x", "scope": 5})
    with pytest.raises(OAuthError):
        request_validate.validate_client_body({"token": 5, "client_id": "a"}, token_required=True)
    with pytest.raises(OAuthError):
        request_validate.validate_client_body({"token": "x", "token_type_hint": 5}, token_required=True)
    with pytest.raises(OAuthError):
        request_validate.check_redirect_syntax("http://[::1")
    with pytest.raises(OAuthError):
        request_validate.check_resource_syntax("http://[::1")
    with pytest.raises(OAuthError):
        request_validate.check_resource_syntax("   ")
    with pytest.raises(OAuthError):
        validate_client_redirect_uri("http://[::1", "native")
    with pytest.raises(OAuthError):
        validate_client_redirect_uri("https://client.example.com/cb#frag", "web")
    with pytest.raises(OAuthError):
        validate_client_redirect_uri("https://user@client.example.com/cb", "web")
    with pytest.raises(OAuthError):
        validate_client_redirect_uri("https://localhost./cb", "web")
    assert is_native_redirect("com.example.app:/cb") is True
    assert is_native_redirect("notauri") is False
    assert is_native_redirect("https://client.example.com/cb") is False
    assert is_native_redirect("http://[::1") is False

    assert validate_jwks_uri("notauri") == "jwks_uri must be a valid URL"
    assert validate_jwks_uri("http://client.example.com/jwks.json") == "jwks_uri must use HTTPS"
    assert validate_jwks_uri("https://user@client.example.com/jwks.json") == "jwks_uri must not contain credentials"
    assert validate_jwks_uri("https://client.example.com/jwks.json#frag") == "jwks_uri must not include a fragment component"
    assert validate_jwks_uri("https://client.example.com/jwks.json") is None


def test_redirect_resource_syntax_rules() -> None:

    with pytest.raises(OAuthError, match="parseable"):
        check_redirect_syntax("https://example.com:abc/x")
    with pytest.raises(OAuthError, match="parseable"):
        check_redirect_syntax("http:///cb")
    with pytest.raises(OAuthError, match="parseable"):
        check_redirect_syntax("http://ho st/cb")
    with pytest.raises(OAuthError, match="Check this field"):
        check_resource_syntax("https://ho st/x")
    with pytest.raises(OAuthError, match="Check this field"):
        check_resource_syntax("https://example.com:abc/x")
