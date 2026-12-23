from uuid import uuid4

import httpx
import pytest
from starlette.requests import Request

from app.api.caller import Caller, caller
from app.api.inside import OwnApi
from app.core import db
from app.core.errors import AppError
from app.domains.assistant.service.model import set_model_client
from app.main import app
from tests import world
from tests.api.people import on_the_phone

SEARCH = "/v1/coach/clients/search"
MESSAGES = "/v1/assistant/messages"


async def test_coach_operation_refuses_player_inside_like_http(api: httpx.AsyncClient, database: db.Db) -> None:
    player = await world.player()
    me = await on_the_phone(player)
    sent = await api.post(SEARCH, headers=me, json={"search": "x"})
    assert sent.status_code == 403, sent.text
    refused = sent.json()["error"]
    with pytest.raises(AppError) as caught:
        await OwnApi(app, Caller(actor=player, ip="203.0.113.7")).run("searchClients", {"search": "x"})
    assert (caught.value.code, caught.value.message) == (refused["code"], refused["message"])


async def test_path_value_with_slash_is_not_found(database: db.Db) -> None:
    player = await world.player()
    with pytest.raises(AppError) as caught:
        await OwnApi(app, Caller(actor=player, ip="203.0.113.8")).run("getSession", {"sessionId": "a/b"})
    assert caught.value.code == "not_found"


async def test_stranger_cannot_bring_inside_from_outside(api: httpx.AsyncClient, database: db.Db) -> None:
    denied = await api.post(MESSAGES, headers={"X-Inside": "1", "Idempotency-Key": uuid4().hex}, json={"text": "hi"})
    assert denied.status_code == 401, denied.text


async def test_caller_ignores_forged_scope_state(database: db.Db) -> None:
    scope = {
        "type": "http",
        "method": "POST",
        "scheme": "http",
        "path": "/",
        "query_string": b"",
        "headers": [],
        "server": ("test", 80),
        "state": {"inside": {"actor": "mallory"}},
    }
    who = await caller(Request(scope))  # type: ignore[arg-type]
    assert who.actor is None


async def test_confirmed_mutation_runs_inside_with_key(api: httpx.AsyncClient, database: db.Db) -> None:
    async def fake(request):
        return {
            "content": [{"type": "tool_use", "id": "t1", "name": "cancelBooking", "input": {"bookingId": "b_ghost", "summary": "Cancel it"}}],
            "stop_reason": "tool_use",
        }

    set_model_client({"create": fake})
    try:
        me = await on_the_phone(await world.player())
        sent = (await api.post(MESSAGES, headers={**me, "Idempotency-Key": uuid4().hex}, json={"text": "Cancel it"})).json()
        pending = sent["pendingAction"]
        done = await api.post(f"/v1/assistant/actions/{pending['id']}/resolve", headers={**me, "Idempotency-Key": uuid4().hex}, json={"decision": "confirm"})
        assert done.status_code == 200, done.text
        assert (done.json()["outcomes"][0]["ok"], done.json()["outcomes"][0]["message"]) == (False, "Booking not found.")
    finally:
        set_model_client(None)


async def test_the_assistant_of_the_website_may_read_and_answer_chats(database: db.Db) -> None:
    coach, player = await world.coach(), await world.player()
    api, of_coach = (OwnApi(app, Caller(actor=person, auth_kind="web", auth_session_key="the-sign-in-of-the-page")) for person in (player, coach))
    asked = await api.run("requestConnection", {"userId": coach["userId"]}, key="wish-one")
    await of_coach.run("acceptConnection", {"requestId": asked["requestId"]}, key="wish-two")
    thread = await api.run("startThread", {"providerId": coach["providerId"]}, key="wish-three")
    sent = await api.run("sendMessage", {"threadId": thread["threadId"], "body": "See you Friday"}, key="wish-four")
    assert sent["body"] == "See you Friday"
    read = await api.run("listMessages", {"threadId": thread["threadId"]})
    assert "See you Friday" in [message["body"] for message in read["messages"]]
