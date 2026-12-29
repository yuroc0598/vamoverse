import pytest

from app.core import db
from app.domains.connector.mcp.oauth import client_auth
from app.domains.connector.mcp.oauth.client_auth import validate_client_credentials, validate_client_scopes
from app.domains.connector.mcp.oauth.instance import OAuthError
from tests import world
from tests.connector.assistant import (
    KEY,
    _basic,
    _client,
    _dcr_json,
    _exchange,
    _form,
    _full_code,
    _good,
    _oauth_user,
    _register,
    _secret_client,
    _tokens,
)


async def test_client_auth_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        bearer = await _exchange(client, {"grant_type": "authorization_code", "code": "x"}, "Bearer abc")
        assert bearer.status_code == 401, bearer.text
        assert "WWW-Authenticate" in bearer.headers
        garbage = await _exchange(client, {"grant_type": "authorization_code", "code": "x"}, "@@@ abc")
        assert garbage.status_code == 400, garbage.text
        broken = await _exchange(client, {"grant_type": "authorization_code", "code": "x"}, "Basic not-base64!!")
        assert broken.status_code == 401, broken.text
        ghost = await _exchange(client, {"grant_type": "authorization_code", "code": "x"}, _basic("ghost", "nope"))
        assert ghost.status_code == 401, ghost.text
        client_id, _ = await _register(client)
        code, verifier = await _full_code(client, client_id, actor)
        basic_public = await _exchange(client, _form(client_id, code, verifier), _basic(client_id, "whatever"))
        assert basic_public.status_code == 401, basic_public.text
        secret_public = await _exchange(client, _form(client_id, code, verifier, {"client_secret": "whatever"}))
        assert secret_public.status_code == 400, secret_public.text
        keyed = await _dcr_json(client, _good(client_name="KeyClient", token_endpoint_auth_method="private_key_jwt", jwks={"keys": [KEY]}))
        assert keyed.status_code == 201, keyed.text
        key_id = keyed.json()["client_id"]
        basic_key = await _exchange(client, {"grant_type": "authorization_code", "code": "x", "client_id": key_id}, _basic(key_id, "whatever"))
        assert basic_key.status_code == 401, basic_key.text
        secrets_id, secret = await _secret_client(client)
        key_code, key_verifier = await _full_code(client, secrets_id, actor)
        mixed = await _exchange(client, _form(secrets_id, key_code, key_verifier, {"client_secret": secret}), _basic(secrets_id, secret))
        assert mixed.status_code == 400, mixed.text
        nosecret = await _exchange(client, _form(secrets_id, key_code, key_verifier))
        assert nosecret.status_code == 400, nosecret.text
        wrong = await _exchange(client, _form(secrets_id, key_code, key_verifier), _basic(secrets_id, "wrong"))
        assert wrong.status_code == 401, wrong.text
        removed = await _exchange(client, _form(secrets_id, key_code, key_verifier), _basic(secrets_id, secret))
        assert removed.status_code in (200, 401), removed.text
        await db.db.query('UPDATE "oauthClient" SET "clientSecret" = NULL WHERE "clientId" = $1', [secrets_id])
        gone = await _exchange(client, _form(secrets_id, key_code, key_verifier), _basic(secrets_id, secret))
        assert gone.status_code == 401, gone.text
        await db.db.query('UPDATE "oauthClient" SET "clientSecret" = \'["tampered"]\' WHERE "clientId" = $1', [secrets_id])
        tampered = await _exchange(client, _form(secrets_id, key_code, key_verifier), _basic(secrets_id, secret))
        assert tampered.status_code == 401, tampered.text
        form = _form(secrets_id, key_code, key_verifier)
        form["client_secret"] = ""
        empty_secret = await _exchange(client, form, None)
        assert empty_secret.status_code == 400, empty_secret.text


async def test_secretless_basic_client_is_refused(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _secret_client(client)
        with pytest.raises(OAuthError, match="client secret must be provided"):
            await validate_client_credentials(db.db, client_id, None, None, "client_secret_basic", False)


def test_client_scope_validation_rules() -> None:

    validate_client_scopes({}, None)
    validate_client_scopes({"scopes": None}, ["read"])
    validate_client_scopes({"scopes": ["read"]}, ["read"])
    with pytest.raises(OAuthError):
        validate_client_scopes({"scopes": ["read"]}, ["write"])


def test_client_auth_body_rules() -> None:
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth(None, None, {"client_id": 5})
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth(None, None, {"client_id": "a", "client_secret": 5})
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth(None, [("client_id", "a"), ("client_id", "b")], {})
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth(None, [("client_secret", "a"), ("client_secret", "b")], {"client_id": "a"})
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth("Basic eA==", None, {"client_id": "a", "client_secret": "s"})
    with pytest.raises(OAuthError):
        client_auth.normalize_client_auth(None, None, {"client_id": "a", "client_secret": "s", "client_assertion": "x"})
    merged = client_auth.normalize_client_auth(None, [("client_id", "a")], {"client_id": "b", "client_secret": "s"})
    assert merged["client_id"] == "a"


def test_basic_decoding_rules() -> None:
    with pytest.raises(ValueError):
        client_auth._decode_basic("Bearer abc")
    with pytest.raises(ValueError):
        client_auth._decode_basic("Basic not-base64!!")
    with pytest.raises(ValueError):
        client_auth._decode_basic("Basic bm9jb2xvbg==")
    with pytest.raises(ValueError):
        client_auth._decode_basic("Basic OmVtcHR5aWQ=")
    assert client_auth._decode_basic("Basic YTpi") == ("a", "b")


async def test_gate_audit_error_is_logged(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, secret = await _secret_client(client)
        tokens = await _tokens(client, client_id, actor, "read write offline_access", _basic(client_id, secret))
        response = await _exchange(
            client, {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}, _basic(client_id, "wrong")
        )
        assert response.status_code == 401, response.text
        rows = await db.db.query("SELECT error_reason FROM assistant_audit_log WHERE user_id = $1 AND tool = 'oauth'", [actor["userId"]])
        assert any(row["error_reason"] == "invalid_client" for row in rows)
