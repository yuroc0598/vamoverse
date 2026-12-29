import base64
import hashlib
import json
import secrets
from typing import Any
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx

from app.core import db, settings
from app.core import json as codec
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import config, users
from app.domains.connector.mcp.oauth.tokens import hash_oauth_token, oauth_token_source
from app.main import app
from tests import world

SITE = {"Sec-Fetch-Site": "same-origin"}
ORIGIN = {"origin": "http://localhost:3000"}
KEYS = "https://client.example.com/keys"
KEY = {"kty": "OKP", "crv": "Ed25519", "x": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}

_ip_count = 0


def _ip() -> str:
    global _ip_count
    _ip_count += 1
    return f"203.0.113.{_ip_count % 250 + 1}"


def _pkce() -> tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def _register(client: httpx.AsyncClient, name: str = "TestApp", method: str = "none") -> tuple[str, str | None]:
    response = await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000"},
        json={
            "redirect_uris": ["https://client.example.com/callback"],
            "client_name": name,
            "token_endpoint_auth_method": method,
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return body["client_id"], body.get("client_secret")


async def _dcr_post(client: httpx.AsyncClient, body: dict[str, Any], ip: str | None = None) -> httpx.Response:
    return await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": ip or _ip()},
        json=body,
    )


async def _login(user_id: str) -> str:
    session = await users.create_oauth_login_session(user_id)
    return session["token"]


async def _oauth_user(actor: dict[str, Any]) -> dict[str, Any]:
    await users.ensure_oauth_user(db.db, {"id": actor["userId"], "email": actor["email"], "name": actor["displayName"] or "Test User"})
    return actor


async def _app_cookie(client: httpx.AsyncClient, email: str) -> str:
    response = await client.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test", "x-forwarded-for": _ip()}, json={"email": email, "verify": False})
    assert response.status_code == 200, response.text
    return response.headers["set-cookie"].split(";")[0]


async def _code(client: httpx.AsyncClient, client_id: str, oauth_cookie: str, app_cookie: str, scope: str, prompt: str | None = None) -> tuple[str, str]:
    verifier, challenge = _pkce()
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": "https://client.example.com/callback",
        "scope": scope,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "resource": config.mcp_resource_url(),
        "state": "test",
    }
    if prompt is not None:
        params["prompt"] = prompt
    query = urlencode(params)
    authorized = await client.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    location = authorized.headers["location"]
    assert "code=" not in urlsplit(location).query, location
    oauth_query = urlsplit(location).query
    approved = await client.post(
        "/api/assistant/consent",
        json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
        headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
    )
    assert approved.status_code == 200, approved.text
    code = parse_qs(urlsplit(approved.json()["data"]["url"]).query)["code"][0]
    return code, verifier


async def _exchange(client: httpx.AsyncClient, form: dict[str, str], auth: str | None = None) -> httpx.Response:
    headers = {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": _ip(),
        "origin": "http://localhost:3000",
    }
    if auth is not None:
        headers["authorization"] = auth
    return await client.post("/api/oauth/oauth2/token", content=urlencode(form), headers=headers)


def _basic(client_id: str, secret: str) -> str:
    return "Basic " + base64.b64encode(f"{client_id}:{secret}".encode()).decode()


async def _tokens(client: httpx.AsyncClient, client_id: str, actor: dict[str, Any], scope: str = "read write", auth: str | None = None) -> dict[str, Any]:
    oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
    app_cookie = await _app_cookie(client, actor["email"])
    code, verifier = await _code(client, client_id, oauth_cookie, app_cookie, scope)
    response = await _exchange(
        client,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://client.example.com/callback",
            "client_id": client_id,
            "code_verifier": verifier,
            "resource": config.mcp_resource_url(),
        },
        auth,
    )
    assert response.status_code == 200, response.text
    return response.json()


def _deps() -> dict[str, Any]:
    return {"db": db.db, "draftSecret": settings.secret("MCP_DRAFT_SECRET")}


async def _verified(token: str) -> dict[str, Any]:
    verified = await mcp_auth.verify_token(db.db, token, oauth_token_source(db.db))
    assert verified is not None
    return verified


def _params(client_id: str, **over: str) -> dict[str, str]:
    _verifier, challenge = _pkce()
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": "https://client.example.com/callback",
        "scope": "read",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "resource": config.mcp_resource_url(),
        "state": "cover",
    }
    params.update(over)
    return params


async def _authorize(client: httpx.AsyncClient, params: dict[str, str], user_id: str, cookie: str | None = None) -> httpx.Response:
    headers = {"x-forwarded-for": _ip()}
    if cookie is None:
        headers["cookie"] = users.oauth_session_cookie(await _login(user_id))
    elif cookie:
        headers["cookie"] = cookie
    return await client.get(f"/api/oauth/oauth2/authorize?{urlencode(params)}", headers=headers)


async def _secret_client(client: httpx.AsyncClient) -> tuple[str, str]:
    client_id, secret = await _register(client, "MatrixSecret", "client_secret_basic")
    assert secret is not None
    return client_id, secret


async def _full_code(client: httpx.AsyncClient, client_id: str, actor: dict[str, Any], scope: str = "read", challenge: bool = True) -> tuple[str, str]:
    app_cookie = await _app_cookie(client, actor["email"])
    oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
    return await _code(client, client_id, oauth_cookie, app_cookie, scope, prompt="consent")


def _form(client_id: str, code: str, verifier: str | None, extra: dict[str, str] | None = None) -> dict[str, str]:
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": "https://client.example.com/callback",
        "client_id": client_id,
    }
    if verifier is not None:
        form["code_verifier"] = verifier
    if extra:
        form.update(extra)
    return form


async def _dcr_json(client: httpx.AsyncClient, body: dict[str, Any]) -> httpx.Response:

    return await client.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip(), "origin": "http://localhost:3000", "content-type": "application/json"},
        content=codec.dumps(body),
    )


def _good(**over: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"redirect_uris": ["https://client.example.com/callback"], "client_name": "Matrix"}
    body.update(over)
    return body


def _rpc(method: str, params: Any, rpc_id: Any = 1) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rpc_id, "method": method, "params": params}


async def _post(client: httpx.AsyncClient, body: Any, token: str | None = None) -> httpx.Response:
    headers = {"content-type": "application/json", "accept": "application/json, text/event-stream"}
    if token is not None:
        headers["authorization"] = f"Bearer {token}"
    return await client.post("/api/mcp", json=body, headers=headers)


def _events(response: httpx.Response) -> list[Any]:
    return [json.loads(line[6:]) for line in response.text.split("\n") if line.startswith("data: ")]


async def _row(code: str) -> dict[str, Any]:

    [row] = await db.db.query("SELECT value FROM verification WHERE identifier = $1", [hash_oauth_token(code)])
    return json.loads(row["value"])


async def _tamper(code: str, mutate: Any) -> None:

    value = await _row(code)
    mutate(value)
    await db.db.query("UPDATE verification SET value = $1 WHERE identifier = $2", [json.dumps(value), hash_oauth_token(code)])


async def _token_for(actor: dict[str, Any], scope: str = "read write") -> str:
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, actor, scope)
        return body["access_token"]


async def _coach_token() -> tuple[dict[str, Any], str]:
    coach = await world.coach()
    return coach, await _token_for(coach)


async def _call(token: str, method: str, params: Any) -> httpx.Response:
    async with await _client() as client:
        return await _post(client, _rpc(method, params), token)


async def _seed_resource(identifier: str, scopes: str | None, disabled: bool) -> None:
    await db.db.query(
        'INSERT INTO "oauthResource" ("id", identifier, name, "allowedScopes", disabled, "createdAt", "updatedAt", "policyVersion")'
        " VALUES ($1, $2, $3, $4, $5, now(), now(), 1) ON CONFLICT DO NOTHING",
        [f"res_{secrets.token_hex(4)}", identifier, identifier, scopes, disabled],
    )


async def _resourceless_token(client: httpx.AsyncClient, client_id: str, actor: dict[str, Any], app_cookie: str) -> str:
    verifier, challenge = _pkce()
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": "https://client.example.com/callback",
        "scope": "read",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": "bare",
    }
    oauth_cookie = users.oauth_session_cookie(await _login(actor["userId"]))
    authorized = await client.get(f"/api/oauth/oauth2/authorize?{urlencode(params)}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    oauth_query = urlsplit(authorized.headers["location"]).query
    approved = await client.post(
        "/api/assistant/consent",
        json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
        headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
    )
    assert approved.status_code == 200, approved.text
    code = parse_qs(urlsplit(approved.json()["data"]["url"]).query)["code"][0]
    exchanged = await _exchange(
        client,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://client.example.com/callback",
            "client_id": client_id,
            "code_verifier": verifier,
        },
    )
    assert exchanged.status_code == 200, exchanged.text
    return exchanged.json()["access_token"]


async def _introspect(client: httpx.AsyncClient, form: dict[str, str], auth: str | None = None) -> httpx.Response:
    headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN}
    if auth is not None:
        headers["authorization"] = auth
    return await client.post("/api/oauth/oauth2/introspect", content=urlencode(form), headers=headers)


async def _revoke(client: httpx.AsyncClient, form: dict[str, str], auth: str | None = None) -> httpx.Response:
    headers = {"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": _ip(), **ORIGIN}
    if auth is not None:
        headers["authorization"] = auth
    return await client.post("/api/oauth/oauth2/revoke", content=urlencode(form), headers=headers)


async def _userinfo(client: httpx.AsyncClient, auth: str | None = None, body: str | None = None) -> httpx.Response:
    headers = {"x-forwarded-for": _ip(), **ORIGIN}
    if auth is not None:
        headers["authorization"] = auth
    if body is not None:
        headers["content-type"] = "application/x-www-form-urlencoded"
        return await client.post("/api/oauth/oauth2/userinfo", content=urlencode({"access_token": body}), headers=headers)
    return await client.get("/api/oauth/oauth2/userinfo", headers=headers)


def _verified_sample() -> Any:
    return {"sub": "u", "userId": "u", "clientId": "", "clientName": None, "scopes": [], "roles": [], "providerId": None, "expiresAt": None}
