from urllib.parse import urlencode
from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from app.domains.assistant.service.model import set_model_client
from app.domains.connector.mcp.oauth import config, users
from tests import world
from tests.api.people import on_the_phone, refusal

AGENTS = "/v1/ai-agents"
AVAILABLE = "/v1/available-ai-agents"
MESSAGES = "/v1/assistant/messages"
SITE = {"Sec-Fetch-Site": "same-origin"}
_nth = [0]


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _ip() -> str:
    _nth[0] += 1
    return f"10.11.{_nth[0] // 250}.{(_nth[0] % 250) + 1}"


async def _connect(api: httpx.AsyncClient, actor: Actor, scope: str = "read write") -> str:
    callback = "https://claude.ai/api/mcp/auth_callback"
    await users.ensure_oauth_user(db.db, {"id": actor["userId"], "email": actor["email"], "name": actor["displayName"]})
    registered = await api.post(
        "/api/oauth/oauth2/register",
        headers={"x-forwarded-for": _ip()},
        json={"redirect_uris": [callback], "client_name": "Story", "token_endpoint_auth_method": "none"},
    )
    client_id = registered.json()["client_id"]
    oauth_cookie = users.oauth_session_cookie((await users.create_oauth_login_session(actor["userId"]))["token"]).split(";")[0]
    login = await api.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test", "x-forwarded-for": _ip()}, json={"email": actor["email"], "verify": False})
    app_cookie = login.headers["set-cookie"].split(";")[0]
    query = urlencode(
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": callback,
            "scope": scope,
            "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            "code_challenge_method": "S256",
            "resource": config.mcp_resource_url(),
            "state": "s",
        }
    )
    authorized = await api.get(f"/api/oauth/oauth2/authorize?{query}", headers={"cookie": oauth_cookie, "x-forwarded-for": _ip()})
    assert authorized.status_code == 302, authorized.text
    oauth_query = authorized.headers["location"].split("?", 1)[1]
    approved = await api.post(
        "/api/assistant/consent",
        json={"clientId": client_id, "oauthQuery": oauth_query, "action": "approve"},
        headers={"cookie": f"{app_cookie}; {oauth_cookie}", "x-forwarded-for": _ip(), **SITE},
    )
    assert approved.status_code == 200, approved.text
    return client_id


async def test_agent_story(api: httpx.AsyncClient, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    player = await world.player()
    me = await on_the_phone(player)
    listed = (await api.get(AVAILABLE, headers=me)).json()["items"]
    assert [agent["key"] for agent in listed] == ["claude", "chatgpt", "other"]
    allowed = await api.post(AGENTS, headers=_new(me), json={"clientKey": "claude", "scopes": ["read", "write"]})
    assert (allowed.status_code, allowed.json()["preApproved"], allowed.json()["clientName"]) == (201, True, "Claude")
    mine = (await api.get(AGENTS, headers=me)).json()["items"]
    assert [(grant["clientId"], grant["state"]) for grant in mine] == [("claude", "preapproved")]
    client_id = await _connect(api, player)
    mine = (await api.get(AGENTS, headers=me)).json()["items"]
    assert (client_id, "connected", ["read", "write"]) in [(grant["clientId"], grant["state"], grant["scopes"]) for grant in mine]
    narrowed = await api.patch(f"{AGENTS}/{client_id}", headers=me, json={"scopes": ["read"]})
    assert (narrowed.status_code, narrowed.json()["grant"]["scopes"]) == (200, ["read"])
    widen = await api.patch(f"{AGENTS}/{client_id}", headers=me, json={"scopes": ["read", "write"]})
    assert (widen.status_code, widen.json()["error"]["code"]) == (409, "conflict")
    gone = (await api.delete(f"{AGENTS}/{client_id}", headers=me)).json()
    assert (gone["revoked"], gone["notice"] is not None) == (True, True)
    again = (await api.delete(f"{AGENTS}/{client_id}", headers=me)).json()
    assert (again["revoked"], again["notice"]) == (False, None)


async def test_agent_refusals(api: httpx.AsyncClient) -> None:
    assert refusal(await api.get(AGENTS))[0] == 401
    me = await on_the_phone(await world.player())
    unknown = await api.post(AGENTS, headers=_new(me), json={"clientKey": "claude", "scopes": ["read"]})
    assert unknown.status_code == 201
    assert (await api.post(AGENTS, headers=_new(me), json={"clientKey": "nope", "scopes": ["read"]})).status_code == 422
    assert (await api.post(AGENTS, headers=_new(me), json={"clientKey": "claude", "scopes": []})).status_code == 422
    assert (await api.patch(f"{AGENTS}/ghost", headers=me, json={"scopes": ["read"]})).status_code == 400


async def test_assistant_story(api: httpx.AsyncClient) -> None:
    async def hello(request):
        return {"content": [{"type": "text", "text": "Hello there"}], "stop_reason": "end_turn"}

    set_model_client({"create": hello})
    try:
        me = await on_the_phone(await world.player())
        first = (await api.get(MESSAGES, headers=me)).json()
        assert (first["threadId"], first["messages"], first["pendingAction"]) == (None, [], None)
        sent = await api.post(MESSAGES, headers=_new(me), json={"text": "Anything new?"})
        assert (sent.status_code, sent.json()["reply"]) == (201, "Hello there")
        thread = sent.json()["threadId"]
        assert (await api.get(MESSAGES, headers=me)).json()["threadId"] == thread
        assert (await api.delete(MESSAGES, headers=me)).status_code == 204
        assert (await api.get(MESSAGES, headers=me)).json()["threadId"] != thread
    finally:
        set_model_client(None)


async def test_assistant_resolve_cancel(api: httpx.AsyncClient) -> None:
    async def fake(request):
        return {
            "content": [{"type": "tool_use", "id": "t1", "name": "cancelBooking", "input": {"bookingId": "b_ghost", "summary": "Cancel the booking"}}],
            "stop_reason": "tool_use",
        }

    set_model_client({"create": fake})
    try:
        me = await on_the_phone(await world.player())
        sent = (await api.post(MESSAGES, headers=_new(me), json={"text": "Cancel my booking"})).json()
        pending = sent["pendingAction"]
        assert pending["actions"][0]["command"] == "cancelBooking"
        fell = await api.post(f"/v1/assistant/actions/{pending['id']}/resolve", headers=_new(me), json={"decision": "cancel"})
        assert (fell.status_code, fell.json()["outcomes"][0]["ok"]) == (200, False)
        missing = await api.post("/v1/assistant/actions/ghost/resolve", headers=_new(me), json={"decision": "confirm"})
        assert (missing.status_code, missing.json()["error"]["code"]) == (409, "conflict")
    finally:
        set_model_client(None)
