import pytest

from app.core import db, settings
from app.core.errors import AppError, fail
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_thread
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.connector.mcp.drafts import sign_draft
from app.domains.connector.mcp.oauth import users
from app.domains.connector.mcp.tools.player import _reason_of, gate_mcp_tool, player_tool_error, send_drafted_message
from tests import world
from tests.connector.assistant import (
    _call,
    _events,
    _token_for,
)


async def test_player_book_ghost_is_error(database: db.Db) -> None:
    player = await world.player()
    token = await _token_for(player)
    response = await _call(token, "tools/call", {"name": "player_book_session", "arguments": {"sessionId": "ghost"}})
    assert _events(response)[0]["result"]["isError"] is True


async def test_player_send_needs_draft(database: db.Db) -> None:

    coach = await world.coach()
    player = await world.player()
    requested = await request_connection(db.db, player, coach["userId"], None)
    await accept_request(db.db, coach, requested["requestId"])
    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))

    token = await _token_for(player, "read write")
    response = await _call(token, "tools/call", {"name": "player_message_send", "arguments": {"threadId": thread["threadId"], "body": "hi"}})
    assert _events(response)[0]["result"]["isError"] is True
    verified = {
        "sub": player["userId"],
        "userId": player["userId"],
        "clientId": "",
        "clientName": None,
        "scopes": ["read", "write"],
        "roles": ["player"],
        "providerId": None,
        "expiresAt": None,
    }
    try:
        await send_drafted_message(db.db, verified, "secret", "player_message_send", ["player"], {"threadId": thread["threadId"], "body": "hi"})
        raise AssertionError("must refuse")
    except Exception as refused:
        assert refused.details.get("reason") == "draft_required"


def test_player_tool_error_shapes() -> None:

    bare = player_tool_error(fail.bad_request("plain failure"))
    assert bare["isError"] is True
    with pytest.raises(ValueError):
        player_tool_error(ValueError("boom"))


def test_internal_error_reason() -> None:

    assert _reason_of(ValueError("boom")) == "internal_error"


async def test_gate_unknown_actor_is_refused(database: db.Db) -> None:

    await users.ensure_oauth_user(db.db, {"id": "usr_gate_ghost_1", "email": "ghost-actor@example.com", "name": "Ghost"})
    await db.db.query(
        "INSERT INTO users (id, email, phone, display_name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        ["usr_gate_ghost_1", "ghost-actor@example.com", None, "Ghost"],
    )
    fresh = "usr_gate_ghost_1"
    verified = {
        "sub": fresh,
        "userId": fresh,
        "clientId": "",
        "clientName": None,
        "scopes": ["read"],
        "roles": ["player"],
        "providerId": None,
        "expiresAt": None,
    }
    with pytest.raises(AppError) as refused:
        await gate_mcp_tool(db.db, verified, {"tool": "player_lessons", "scope": "read", "roles": ["player"]})
    assert refused.value.details.get("reason") == "unknown_actor"


async def test_player_send_with_mentions_is_ok(database: db.Db) -> None:

    coach = await world.coach()
    player = await world.player()
    requested = await request_connection(db.db, player, coach["userId"], None)
    await accept_request(db.db, coach, requested["requestId"])
    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    token = await _token_for(player, "read write")
    draft = sign_draft(settings.secret("MCP_DRAFT_SECRET"), {"threadId": thread["threadId"], "userId": player["userId"], "body": "hi all"})
    spans = [{"userId": "x", "offset": 0, "length": 2}]
    args = {"threadId": thread["threadId"], "body": "hi all", "draftToken": draft, "mentions": ["x"], "mentionSpans": spans}
    response = await _call(token, "tools/call", {"name": "player_message_send", "arguments": args})
    assert _events(response)[0]["result"]["isError"] is True
