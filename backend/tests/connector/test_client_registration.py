from app.core import db
from app.domains.connector.mcp.oauth.clients import ClientRegistration, _registration_response
from app.domains.connector.mcp.oauth.register_validate import supported_jwt_alg
from tests import world
from tests.connector.assistant import (
    KEY,
    _client,
    _dcr_json,
    _dcr_post,
    _good,
    _ip,
    _oauth_user,
)


async def test_dcr_validation_matrix(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        cases = [
            ({"redirect_uris": "https://x.example.com/cb"}, "redirect_uris must be a array"),
            ({"redirect_uris": []}, "redirect_uris"),
            ({"redirect_uris": ["notauri"]}, "Invalid URL"),
            ({"redirect_uris": ["javascript:alert(1)"]}, "javascript"),
            ({"redirect_uris": ["https://client.example.com/cb#frag"]}, "fragment"),
            ({"redirect_uris": [5]}, "must be a string"),
            ({"redirect_uris": ["myapp:callback"]}, "reserved scheme"),
            ({"scope": 5}, "scope must be a string"),
            ({"scope": "admin"}, "cannot request scope admin"),
            ({"client_name": 5}, "client_name must be a string"),
            ({"client_name": "  "}, "client_name cannot be empty"),
            ({"client_uri": 5}, "client_uri must be a string"),
            ({"contacts": "a@b.c"}, "contacts must be a array"),
            ({"contacts": []}, "contacts"),
            ({"contacts": [5]}, "contacts[0] must be a string"),
            ({"contacts": [""]}, "contacts[0]"),
            ({"post_logout_redirect_uris": "x"}, "post_logout_redirect_uris must be a array"),
            ({"post_logout_redirect_uris": ["notauri"]}, "post_logout_redirect_uris"),
            ({"post_logout_redirect_uris": ["not-a-uri"]}, "Invalid URL"),
            ({"post_logout_redirect_uris": ["http://[::1/cb"]}, "Invalid URL"),
            ({"backchannel_logout_uri": 5}, "backchannel_logout_uri must be a string"),
            ({"backchannel_logout_uri": "https://client.example.com/back"}, "jwt plugin"),
            ({"backchannel_logout_session_required": "yes"}, "must be a boolean"),
            ({"token_endpoint_auth_method": 5}, "token_endpoint_auth_method must be a string"),
            ({"token_endpoint_auth_method": "   "}, "token_endpoint_auth_method"),
            ({"token_endpoint_auth_method": "rot13"}, "token_endpoint_auth_method"),
            ({"grant_types": "code"}, "grant_types must be a array"),
            ({"grant_types": []}, "grant_types"),
            ({"grant_types": [5]}, "grant_types[0] must be a string"),
            ({"grant_types": []}, "grant_types"),
            ({"grant_types": [""]}, "grant_types[0]"),
            ({"grant_types": ["saml"]}, "no mutually supported grant_type"),
            ({"grant_types": ["bogus_grant"]}, "no mutually supported"),
            ({"response_types": "code"}, "response_types must be a array"),
            ({"response_types": []}, "must be included"),
            ({"response_types": ["token"]}, "must be one of: code"),
            ({"application_type": "tv"}, "must be one of: web, native"),
            ({"subject_type": "hidden"}, "must be one of: public, pairwise"),
            ({"dpop_bound_access_tokens": "yes"}, "dpop_bound_access_tokens must be a boolean"),
            ({"resources": "x"}, "resources must be a array"),
            ({"resources": [5]}, "resources[0] must be a string"),
            ({"resources": ["https://other.example.com/api"]}, "not allowed for client registration"),
            ({"skip_consent": True}, "skip_consent must be a never"),
            ({"jwks": []}, "jwks must be a object"),
            ({"jwks": {"keys": "x"}}, "jwks.keys must be a array"),
            ({"jwks": {"keys": []}}, "jwks.keys"),
            ({"jwks": {"keys": ["x"]}}, "must be a record"),
            ({"jwks": {"keys": [{"kty": "oct", "k": "x"}]}}, "only public asymmetric keys"),
            ({"jwks": {"keys": [{"kty": "RSA", "n": "x"}]}}, "required key parameters"),
            ({"jwks": {"keys": [{"kty": "EC", "crv": "P-256"}]}}, "required key parameters"),
            ({"jwks": {"keys": [{"kty": "RSA", "n": "x", "e": "y", "alg": "none"}]}}, "must be supported"),
            ({"jwks_uri": 5}, "jwks_uri must be a string"),
            ({"jwks_uri": "https://client.example.com/jwks.json"}, "trusted origin"),
            ({"jwks_uri": "https://127.0.0.1/jwks.json"}, "private or reserved"),
            ({"token_endpoint_auth_method": "private_key_jwt"}, "either jwks or jwks_uri"),
            ({"jwks_uri": "https://[::1]/jwks.json"}, "private or reserved"),
            ({"jwks_uri": "http://[::1/x"}, "valid URL"),
            ({"software_statement": "stmt"}, None),
        ]
        for body, needle in cases:
            response = await _dcr_json(client, _good(**body))
            if needle is None:
                assert response.status_code == 201, (body, response.text)
            else:
                assert response.status_code == 400, (body, response.text)
                assert needle in response.text, (body, response.text)
        listed = await _dcr_json(client, _good(grant_types=["authorization_code", "refresh_token"]))
        assert listed.status_code == 201, listed.text
        assert listed.json()["grant_types"] == ["authorization_code", "refresh_token"]
        refresh_only = await _dcr_json(client, _good(grant_types=["refresh_token"]))
        assert refresh_only.status_code == 201, refresh_only.text
        native_loopback = await _dcr_json(client, _good(application_type="native", redirect_uris=["http://127.0.0.2:8090/cb"]))
        assert native_loopback.status_code == 400, native_loopback.text
        assert "loopback" in native_loopback.text


async def test_dcr_registers_public_client_https_redirect(database: db.Db) -> None:
    async with await _client() as client:
        response = await _dcr_post(
            client,
            {
                "redirect_uris": ["https://client.example.com/callback"],
                "client_name": "Test Assistant",
                "application_type": "web",
                "token_endpoint_auth_method": "none",
            },
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert isinstance(body["client_id"], str)
        assert body["redirect_uris"] == ["https://client.example.com/callback"]
        assert body["client_name"] == "Test Assistant"
        assert "client_secret" not in body


async def test_dcr_accepts_custom_scheme_native_redirect(database: db.Db) -> None:
    async with await _client() as client:
        response = await _dcr_post(
            client,
            {"redirect_uris": ["com.example.assistant:/callback"], "client_name": "Native Assistant", "application_type": "native"},
        )
        assert response.status_code == 201, response.text
        assert response.json()["client_id"]


async def test_dcr_refuses_plain_http_web_redirect(database: db.Db) -> None:
    async with await _client() as client:
        response = await _dcr_post(
            client,
            {"redirect_uris": ["http://evil.example.com/callback"], "client_name": "Evil", "application_type": "web"},
        )
        assert response.status_code == 400
        assert "redirect_uri" in response.text.lower()


async def test_dcr_rate_limits_registrations(database: db.Db) -> None:
    async with await _client() as client:
        ip = _ip()
        for i in range(5):
            response = await _dcr_post(client, {"redirect_uris": [f"https://client{i}.example.com/callback"], "application_type": "web"}, ip)
            assert response.status_code == 201, response.text
        limited = await _dcr_post(client, {"redirect_uris": ["https://client5.example.com/callback"], "application_type": "web"}, ip)
        assert limited.status_code == 429


async def test_dcr_valid_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        variants = [
            _good(token_endpoint_auth_method="client_secret_basic"),
            _good(post_logout_redirect_uris=["https://client.example.com/bye"]),
            _good(post_logout_redirect_uris=["http://127.0.0.1:8090/bye"]),
            _good(application_type="native", redirect_uris=["com.example.app:/cb"]),
            _good(token_endpoint_auth_method="private_key_jwt", jwks={"keys": [KEY]}),
            _good(contacts=["ops@example.com"], client_uri="https://client.example.com", tos_uri="https://client.example.com/tos"),
            _good(subject_type="public", dpop_bound_access_tokens=False, response_types=["code"], grant_types=["authorization_code", "refresh_token"]),
        ]
        for body in variants:
            response = await _dcr_json(client, body)
            assert response.status_code == 201, (body, response.text)


async def test_dcr_secret_returned_once(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(token_endpoint_auth_method="client_secret_basic"))
        assert response.status_code == 201, response.text
        assert response.json().get("client_secret")


async def test_dcr_insecure_post_logout_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(post_logout_redirect_uris=["http://example.com/bye"]))
        assert response.status_code == 400, response.text
        assert "HTTPS" in response.text


async def test_dcr_pairwise_needs_secret_config(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(subject_type="pairwise"))
        assert response.status_code == 400, response.text
        assert "pairwiseSecret" in response.text


async def test_dcr_refresh_only_grant(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(grant_types=["refresh_token"], response_types=[]))
        assert response.status_code == 201, response.text


async def test_dcr_code_response_mismatch_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(grant_types=["refresh_token"], response_types=["code"]))
        assert response.status_code == 400, response.text
        assert "authorization_code" in response.text


async def test_dcr_no_redirects_for_code_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        body = _good()
        del body["redirect_uris"]
        response = await _dcr_json(client, body)
        assert response.status_code == 400, response.text
        assert "Redirect URIs are required" in response.text


async def test_dcr_jwks_exclusive(database: db.Db) -> None:

    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(
            client, _good(token_endpoint_auth_method="private_key_jwt", jwks={"keys": [KEY]}, jwks_uri="https://client.example.com/jwks.json")
        )
        assert response.status_code == 400, response.text
        assert "mutually exclusive" in response.text


async def test_dcr_echoes_metadata(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(
            client,
            _good(
                client_uri="https://client.example.com",
                logo_uri="https://client.example.com/logo.png",
                contacts=["ops@example.com"],
                tos_uri="https://client.example.com/tos",
                policy_uri="https://client.example.com/policy",
                software_id="matrix",
                software_version="2",
                subject_type="public",
            ),
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["contacts"] == ["ops@example.com"]
        assert body["software_id"] == "matrix"
        assert body["subject_type"] == "public"


async def test_dcr_default_method_returns_secret(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good())
        assert response.status_code == 201, response.text
        assert response.json().get("client_secret")


async def test_dcr_web_http_loopback_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(application_type="web", redirect_uris=["http://127.0.0.1:8090/cb"]))
        assert response.status_code == 400, response.text
        assert "https" in response.text


async def test_dcr_web_custom_scheme_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(application_type="web", redirect_uris=["com.example.app:/cb"]))
        assert response.status_code == 400, response.text


async def test_dcr_native_https_loopback_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(application_type="native", redirect_uris=["https://127.0.0.1:8090/cb"]))
        assert response.status_code == 400, response.text
        assert "loopback" in response.text


async def test_dcr_native_remote_http_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(application_type="native", redirect_uris=["http://10.0.0.1:8090/cb"]))
        assert response.status_code == 400, response.text
        assert "loopback" in response.text


async def test_dcr_bad_scheme_is_refused(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await _dcr_json(client, _good(application_type="native", redirect_uris=["foo:bar"]))
        assert response.status_code == 400, response.text


async def test_dcr_post_logout_variants(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        bad = await _dcr_json(client, _good(post_logout_redirect_uris=["http://[::1"]))
        assert bad.status_code == 400, bad.text
        creds = await _dcr_json(client, _good(post_logout_redirect_uris=["https://user@example.com/bye"]))
        assert creds.status_code == 400, creds.text
        assert "credentials" in creds.text


def test_unsupported_jwt_alg_is_rejected() -> None:

    assert supported_jwt_alg({"kty": "EC", "crv": "P-999", "alg": "ES256"}) is False
    assert supported_jwt_alg({"kty": "EC", "alg": "ES256"}) is False
    assert supported_jwt_alg({"alg": "ES256"}) is False


def test_registration_response_echoes_metadata() -> None:

    reg = ClientRegistration(
        body={"software_statement": "stmt"},
        grant_types=["authorization_code"],
        method="private_key_jwt",
        redirect_uris=["https://client.example.com/cb"],
        application_type="web",
        response_types=["code"],
        jwks=None,
        jwks_uri="https://client.example.com/jwks.json",
    )
    response = _registration_response(reg, "cid", None, [], 0)
    assert response["jwks_uri"] == "https://client.example.com/jwks.json"
    assert response["software_statement"] == "stmt"


async def test_register_empty_body_is_400(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        response = await client.post("/api/oauth/oauth2/register", content=b"", headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"})
        assert response.status_code == 400, response.text
