from __future__ import annotations

from app.core import db
from tests.connector.assistant import _client


async def test_discovery_serves_authorization_server_metadata(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.get("/api/oauth/.well-known/oauth-authorization-server")
        assert response.status_code == 200, response.text
        meta = response.json()
        assert meta["issuer"] == "http://localhost:3000/api/oauth"
        assert meta["authorization_endpoint"] == "http://localhost:3000/api/oauth/oauth2/authorize"
        assert meta["token_endpoint"] == "http://localhost:3000/api/oauth/oauth2/token"
        assert meta["registration_endpoint"] == "http://localhost:3000/api/oauth/oauth2/register"
        assert meta["revocation_endpoint"] == "http://localhost:3000/api/oauth/oauth2/revoke"
        assert "code" in meta["response_types_supported"]
        assert meta["code_challenge_methods_supported"] == ["S256"]
        assert "read" in meta["scopes_supported"] and "write" in meta["scopes_supported"]
        assert "authorization_code" in meta["grant_types_supported"]
        assert "refresh_token" in meta["grant_types_supported"]
        assert "client_credentials" not in meta["grant_types_supported"]


async def test_discovery_advertises_cimd(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.get("/api/oauth/.well-known/oauth-authorization-server")
        assert response.json()["client_id_metadata_document_supported"] is True


async def test_discovery_tables_exist(database: db.Db) -> None:
    rows = await db.db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()")
    names = {r["name"] for r in rows}
    for table in (
        "user",
        "session",
        "account",
        "verification",
        "oauthClient",
        "oauthResource",
        "oauthClientResource",
        "oauthRefreshToken",
        "oauthAccessToken",
        "oauthConsent",
        "oauthClientAssertion",
    ):
        assert table in names
