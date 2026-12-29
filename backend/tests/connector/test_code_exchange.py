import asyncio
import json
from datetime import timedelta
from urllib.parse import urlencode

import pytest

from app.core import clock, db
from app.domains.connector.mcp.oauth import replay, request_validate
from app.domains.connector.mcp.oauth.instance import OAuthError
from app.domains.connector.mcp.oauth.register_validate import supported_jwt_alg, supported_public_jwk, validate_jwks_content, validate_registration_body
from app.domains.connector.mcp.oauth.token import token_endpoint
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token
from tests import world
from tests.connector.assistant import (
    _basic,
    _client,
    _exchange,
    _form,
    _full_code,
    _ip,
    _oauth_user,
    _register,
    _secret_client,
    _tamper,
)


def _replay_response() -> dict:
    return {
        "request": {"effectiveScopes": ["read"], "requestedResources": ["https://app.example.com/api/mcp"]},
        "response": {"access_token": "t", "expires_in": 3600, "expires_at": 1700000000, "token_type": "Bearer", "scope": "read"},
    }


async def test_code_for_other_client_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        first_id, _ = await _register(client)
        second_id, second_secret = await _secret_client(client)
        code, verifier = await _full_code(client, first_id, actor)
        response = await _exchange(client, _form(second_id, code, verifier), _basic(second_id, second_secret))
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "invalid_grant"


async def test_used_code_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        first = await _exchange(client, _form(client_id, code, verifier))
        assert first.status_code == 200, first.text
        second = await _exchange(client, _form(client_id, code, verifier))
        assert second.status_code == 400, second.text
        assert second.json()["error"] == "invalid_grant"


async def test_expired_code_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        clock.pin(clock.now() + timedelta(days=2))
        try:
            response = await _exchange(client, _form(client_id, code, verifier))
        finally:
            clock.pin(None)
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "invalid_grant"


async def test_code_with_dead_session_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        [row] = await db.db.query("SELECT value FROM verification WHERE identifier = $1", [hash_oauth_token(code)])
        value = json.loads(row["value"])
        value["sessionId"] = "ghost"
        await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [json.dumps(value), hash_oauth_token(code)])
        response = await _exchange(client, _form(client_id, code, verifier))
        assert response.status_code == 400, response.text


async def test_disabled_client_cannot_exchange(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        code, verifier = await _full_code(client, client_id, actor)
        await db.db.query('UPDATE "oauthClient" SET disabled = true WHERE "clientId" = $1', [client_id])
        response = await _exchange(client, _form(client_id, code, verifier), _basic(client_id, secret))
        assert response.status_code == 401, response.text


async def test_refresh_only_client_cannot_exchange_code(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        code, verifier = await _full_code(client, client_id, actor)
        await db.db.query('UPDATE "oauthClient" SET "grantTypes" = \'["refresh_token"]\' WHERE "clientId" = $1', [client_id])
        response = await _exchange(client, _form(client_id, code, verifier), _basic(client_id, secret))
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "unauthorized_client"


async def test_tampered_code_values_are_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        shapes = [
            "garbage",
            "[1, 2]",
            '{"type": "authorization_code", "query": {}, "userId": 5, "sessionId": "s"}',
            '{"type": "authorization_code", "query": {}, "userId": "u", "sessionId": "s", "referenceId": 5}',
            '{"type": "authorization_code", "query": {}, "userId": "u", "sessionId": "s", "referenceId": null, "authTime": true}',
            '{"type": "authorization_code", "query": {}, "userId": "u", "sessionId": "s", "authTime": null, "resource": "x"}',
        ]
        for shape in shapes:
            fd, fv = await _full_code(client, client_id, actor)
            await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [shape, hash_oauth_token(fd)])
            response = await _exchange(client, _form(client_id, fd, fv))
            assert response.status_code == 400, (shape, response.text)
            assert "malformed verification value" in response.text, (shape, response.text)


async def test_code_without_scope_is_500(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        await _tamper(code, lambda value: value["query"].pop("scope", None))
        response = await _exchange(client, _form(client_id, code, verifier))
        assert response.status_code == 500, response.text


async def test_code_without_bound_redirect_with_redirect_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        await _tamper(code, lambda value: value["query"].pop("redirect_uri", None))
        response = await _exchange(client, _form(client_id, code, verifier))
        assert response.status_code == 400, response.text


async def test_non_string_grant_type_is_refused(database: db.Db) -> None:

    with pytest.raises(OAuthError, match="must be a string"):
        await token_endpoint(db.db, {"grant_type": ["authorization_code"]}, None, "203.0.113.9")


async def test_concurrent_exchange_single_win(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        first, second = await asyncio.gather(
            _exchange(client, _form(client_id, code, verifier)),
            _exchange(client, _form(client_id, code, verifier)),
        )
        codes = sorted([first.status_code, second.status_code])
        assert codes == [200, 400], (first.text, second.text)


def test_token_and_registration_syntax_rules() -> None:
    with pytest.raises(OAuthError):
        request_validate.check_redirect_syntax("notauri")
    with pytest.raises(OAuthError):
        request_validate.check_redirect_syntax("javascript:alert(1)")
    with pytest.raises(OAuthError):
        request_validate.check_redirect_syntax("https://client.example.com/cb#frag")
    request_validate.check_redirect_syntax("https://client.example.com/cb")
    with pytest.raises(OAuthError):
        request_validate.check_resource_syntax("notauri")
    with pytest.raises(OAuthError):
        request_validate.check_resource_syntax("https://other.example.com/api#frag")
    with pytest.raises(OAuthError):
        request_validate.check_resource_syntax("data:text/plain,hi")
    request_validate.check_resource_syntax("https://other.example.com/api")
    with pytest.raises(OAuthError):
        request_validate.validate_token_body({"grant_type": 5})
    with pytest.raises(OAuthError):
        request_validate.validate_client_body({"token": 5}, token_required=True)
    with pytest.raises(OAuthError):
        request_validate.validate_userinfo_body({"access_token": 5})
    assert validate_registration_body([]) is not None
    assert validate_registration_body("nope") is not None
    assert validate_jwks_content({"keys": []}) is not None
    assert validate_jwks_content({"keys": [{"kty": "oct", "k": "x"}]}) is not None
    assert supported_public_jwk({"kty": "RSA", "n": "x", "e": "y"}) is True
    assert supported_public_jwk({"kty": "RSA"}) is False
    assert supported_public_jwk({"kty": "OKP", "crv": "Ed25519", "x": "y"}) is True
    assert supported_public_jwk({"kty": "EC", "crv": "P-256", "x": "y", "y": "z"}) is True
    assert supported_public_jwk({"kty": "nope"}) is False
    assert supported_jwt_alg({}) is True
    assert supported_jwt_alg({"alg": "none"}) is False
    assert supported_jwt_alg({"kty": "RSA", "alg": "RS256"}) is True
    assert supported_jwt_alg({"kty": "RSA", "alg": "ES256"}) is False
    assert supported_jwt_alg({"kty": "EC", "crv": "P-256", "alg": "ES256"}) is True
    assert supported_jwt_alg({"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA"}) is True
    assert supported_jwt_alg({"kty": "OKP", "alg": "RS256"}) is False


async def test_scope_outside_client_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        await _tamper(code, lambda value: value["query"].update({"scope": "read admin"}))
        response = await _exchange(client, _form(client_id, code, verifier))
        assert response.status_code == 400, response.text
        assert response.json()["error"] == "invalid_scope"


async def test_pkce_exchange_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, _ = await _full_code(client, client_id, actor)
        no_verifier = await _exchange(client, _form(client_id, code, None))
        assert no_verifier.status_code == 400, no_verifier.text
        code2, _ = await _full_code(client, client_id, actor)
        wrong = await _exchange(client, _form(client_id, code2, "wrong-verifier"))
        assert wrong.status_code == 400, wrong.text
        assert wrong.json()["error"] == "invalid_grant"
        secrets_id, secret = await _secret_client(client)
        code3, _ = await _full_code(client, secrets_id, actor)
        no_pkce = await _exchange(client, _form(secrets_id, code3, None), _basic(secrets_id, secret))
        assert no_pkce.status_code == 400, no_pkce.text
        assert "PKCE is required for this client" in no_pkce.json()["error_description"]
        code4, _ = await _full_code(client, secrets_id, actor)
        [row] = await db.db.query("SELECT value FROM verification WHERE identifier = $1", [hash_oauth_token(code4)])
        value = json.loads(row["value"])
        value["query"]["scope"] = "read offline_access"
        await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [json.dumps(value), hash_oauth_token(code4)])
        nonce = await _exchange(client, _form(secrets_id, code4, None), _basic(secrets_id, secret))
        assert nonce.status_code == 400, nonce.text
        assert "PKCE is required" in nonce.json()["error_description"]
        code5, verifier5 = await _full_code(client, secrets_id, actor)
        [row] = await db.db.query("SELECT value FROM verification WHERE identifier = $1", [hash_oauth_token(code5)])
        value = json.loads(row["value"])
        value["query"].pop("code_challenge", None)
        value["query"].pop("code_challenge_method", None)
        await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [json.dumps(value), hash_oauth_token(code5)])
        stripped = await _exchange(client, _form(secrets_id, code5, verifier5), _basic(secrets_id, secret))
        assert stripped.status_code == 400, stripped.text


async def test_redirect_binding_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        mismatch = await _exchange(client, _form(client_id, code, verifier, {"redirect_uri": "https://client.example.com/other"}))
        assert mismatch.status_code == 400, mismatch.text
        code2, verifier2 = await _full_code(client, client_id, actor)
        form = _form(client_id, code2, verifier2)
        del form["redirect_uri"]
        missing = await _exchange(client, form)
        assert missing.status_code == 400, missing.text


async def test_token_grant_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        missing_type = await _exchange(client, {"code": "x", "client_id": "y"})
        assert missing_type.status_code == 400, missing_type.text
        rejected = await _exchange(client, {"grant_type": "password", "username": "u", "password": "p"})
        assert rejected.status_code == 400, rejected.text
        assert rejected.json()["error"] == "unsupported_grant_type"
        missing_client = await _exchange(client, {"grant_type": "authorization_code", "code": "x"})
        assert missing_client.status_code == 400, missing_client.text
        client_id, secret = await _secret_client(client)
        missing_code = await _exchange(client, {"grant_type": "authorization_code", "client_id": client_id}, _basic(client_id, secret))
        assert missing_code.status_code == 400, missing_code.text
        blank = await _exchange(client, {"grant_type": " ", "client_id": client_id}, _basic(client_id, secret))
        assert blank.status_code == 400, blank.text
        dup = await client.post(
            "/api/oauth/oauth2/token",
            content="grant_type=authorization_code&grant_type=refresh_token&client_id=" + client_id,
            headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), "authorization": _basic(client_id, secret)},
        )
        assert dup.status_code == 400, dup.text
        code, verifier = await _full_code(client, client_id, actor)
        form = _form(client_id, code, verifier)
        del form["client_id"]
        no_client = await _exchange(client, form, None)
        assert no_client.status_code == 400, no_client.text
        headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), "origin": "http://localhost:3000"}
        empty = await client.post(
            "/api/oauth/oauth2/token", content=urlencode({"grant_type": "authorization_code", "code": "x", "client_id": ""}), headers=headers
        )
        assert empty.status_code == 400, empty.text


async def test_code_missing_user_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        [row] = await db.db.query("SELECT value FROM verification WHERE identifier = $1", [hash_oauth_token(code)])
        value = json.loads(row["value"])
        value["userId"] = "ghost"
        await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [json.dumps(value), hash_oauth_token(code)])
        ghost = await _exchange(client, _form(client_id, code, verifier))
        assert ghost.status_code == 400, ghost.text
        secrets_id, secret = await _secret_client(client)
        code2, verifier2 = await _full_code(client, secrets_id, actor)
        await db.db.query('DELETE FROM "user" WHERE id = $1', [actor["userId"]])
        deleted = await _exchange(client, _form(secrets_id, code2, verifier2), _basic(secrets_id, secret))
        assert deleted.status_code == 400, deleted.text
        assert "missing user" in deleted.text


def test_replay_rules() -> None:
    assert replay.same_replay(["write", "read"], ["read", "write"]) is True
    assert replay.same_replay(["read"], ["read", "write"]) is False
    assert replay.same_replay(None, None) is True
    assert replay.same_replay(["read"], None) is False
    assert replay.valid_replay(_replay_response()) is not None
    confirmed = _replay_response()
    confirmed["request"]["confirmation"] = "x"
    assert replay.valid_replay(confirmed) is None
    assert replay.valid_replay({"request": {}, "response": {}}) is None
    assert replay.valid_replay([]) is None
    payload = _replay_response()
    stored = replay.seal_replay(payload)
    assert replay.open_replay(stored) == payload
    assert replay.open_replay(stored[:-2] + ("00" if stored[-2:] != "00" else "11")) is None
    assert replay.open_replay("not-hex") is None
    assert replay.normalize_auth_time(None) is None
    assert replay.normalize_auth_time(True) is None
    moment = replay.normalize_auth_time(1700000000000)
    assert moment is not None and moment.year == 2023
    iso = replay.normalize_auth_time("2026-01-01T00:00:00+00:00")
    assert iso is not None and iso.year == 2026
    assert replay.normalize_auth_time("tomorrow") is None
    assert replay.resource_list("a") == ["a"]
    assert replay.resource_list(["a", 1]) == ["a"]
    assert replay.resource_list([1]) is None
