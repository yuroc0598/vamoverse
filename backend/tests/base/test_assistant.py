import copy
import re
from typing import Any

import httpx
import pytest_asyncio

from app.api.inside import OwnApi
from app.core import db
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.assistant.service.model import set_model_client
from app.domains.assistant.service.tools import build_tools
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient

MESSAGES = "/v1/assistant/messages"


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


@pytest_asyncio.fixture
async def unscripted():
    try:
        yield
    finally:
        set_model_client(None)


def scripted(turns: list) -> list:
    requests: list = []

    async def create(req: dict) -> dict:
        requests.append(copy.deepcopy(req))
        content = turns.pop(0)(req) if turns else [{"type": "text", "text": "ok"}]
        stop = "tool_use" if any(b.get("type") == "tool_use" for b in content) else "end_turn"
        return {"content": content, "stop_reason": stop, "usage": {"input_tokens": 1, "output_tokens": 1}}

    set_model_client({"create": create})
    return requests


def text_block(text: str) -> dict:
    return {"type": "text", "text": text}


def tool_block(tool_id: str, name: str, tool_input: dict) -> dict:
    return {"type": "tool_use", "id": tool_id, "name": name, "input": tool_input}


async def _coach_headers(name: str = "Alex Rivera") -> tuple[dict, dict]:
    coach = await world.coach(name)
    session = await open_session(db.db, coach["userId"], "app")
    return coach, {"authorization": f"Bearer {session['token']}"}


async def _send(api: httpx.AsyncClient, headers: dict, message: str) -> dict:
    response = await api.post(MESSAGES, headers=headers, json={"text": message})
    assert response.status_code == 201, response.text[:300]
    return response.json()


def test_exposes_only_commands_the_user_may_run_with_confirmation_summaries_on_changes(database: db.Db) -> None:
    player = {"providerId": None, "userId": "usr_x"}
    coach = {"providerId": "pro_x", "userId": "usr_y"}
    player_tools = build_tools(player, OwnApi(app, None))["tools"]  # type: ignore[arg-type]
    coach_tools = build_tools(coach, OwnApi(app, None))  # type: ignore[arg-type]
    names = [t["name"] for t in player_tools]
    assert "createBooking" in names
    assert "cancelSession" not in names
    coach_names = [t["name"] for t in coach_tools["tools"]]
    assert "cancelSession" in coach_names
    cancel = next(t for t in coach_tools["tools"] if t["name"] == "cancelSession")
    assert {"sessionId", "summary"} <= set(cancel["input_schema"]["required"])
    listed = next(t for t in coach_tools["tools"] if t["name"] == "listCoachSessions")
    assert "summary" not in (listed["input_schema"]["required"] or [])

    assert all(re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", t["name"]) for t in coach_tools["tools"])


async def test_runs_lookups_immediately_and_answers_from_real_data(api: httpx.AsyncClient, database: db.Db, unscripted: None) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach, title="Tuesday Clinic")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])

    def answer(req: dict) -> list:
        [result] = req["messages"][-1]["content"]
        found = "Tuesday Clinic" in str(result.get("content"))
        return [text_block("You have Tuesday Clinic this week." if found else "Nothing found.")]

    requests = scripted([lambda req: [tool_block("t1", "getSession", {"sessionId": session["id"]})], answer])
    reply = await _send(api, headers, "What do I have this week?")
    assert reply["reply"] == "You have Tuesday Clinic this week."
    assert reply["pendingAction"] is None
    assert len(requests) == 2
    assert requests[0]["output_config"] == {"effort": "medium"}


async def test_never_runs_a_change_until_confirmed_then_runs_it_exactly_once(api: httpx.AsyncClient, database: db.Db, unscripted: None) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    scripted(
        [
            lambda req: [
                text_block("I will cancel it."),
                tool_block("t1", "cancelSession", {"sessionId": session["id"], "reason": "Rain", "summary": "Cancel tonight's clinic (rain)"}),
            ],
            lambda req: [text_block("Confirm and I will cancel tonight's clinic and tell everyone.")],
        ]
    )
    reply = await _send(api, headers, "Rain tonight, cancel my clinic")
    [action] = reply["pendingAction"]["actions"]
    assert action["command"] == "cancelSession"
    assert action["note"] == "Cancel tonight's clinic (rain)"
    assert "Rain" in action["description"]
    [row] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session["id"]])
    assert row["status"] == "scheduled"

    stranger = await open_session(db.db, (await world.coach("Other Sam"))["userId"], "app")
    denied = await api.post(
        f"/v1/assistant/actions/{reply['pendingAction']['id']}/resolve",
        headers={"authorization": f"Bearer {stranger['token']}"},
        json={"decision": "confirm"},
    )
    assert denied.status_code == 409, denied.text[:200]
    done = await api.post(f"/v1/assistant/actions/{reply['pendingAction']['id']}/resolve", headers=headers, json={"decision": "confirm"})
    assert done.status_code == 200, done.text[:300]
    [outcome] = done.json()["outcomes"]
    assert outcome["ok"] is True
    assert "ancel" in outcome["summary"]
    [row] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session["id"]])
    assert row["status"] == "cancelled"
    again = await api.post(f"/v1/assistant/actions/{reply['pendingAction']['id']}/resolve", headers=headers, json={"decision": "confirm"})
    assert again.status_code == 409, again.text[:200]


async def test_confirmed_changes_enforce_permissions_and_tool_errors_reach_the_model(api: httpx.AsyncClient, database: db.Db, unscripted: None) -> None:
    _coach, headers = await _coach_headers()
    other = await world.coach("Other Pat")
    other_lesson = await world.lesson(other)
    [others_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [other_lesson["offering"]["id"]])
    requests = scripted(
        [
            lambda req: [tool_block("t1", "getSession", {"sessionId": "ses_missing"})],
            lambda req: [tool_block("t2", "cancelSession", {"sessionId": others_session["id"], "summary": "Cancel a session"})],
            lambda req: [text_block("Confirm?")],
        ]
    )
    reply = await _send(api, headers, "cancel that session")
    [failed] = requests[1]["messages"][-1]["content"]
    assert failed.get("is_error") is True
    assert "not found" in str(failed.get("content")).lower()
    done = await api.post(f"/v1/assistant/actions/{reply['pendingAction']['id']}/resolve", headers=headers, json={"decision": "confirm"})
    assert done.status_code == 200, done.text[:300]
    [outcome] = done.json()["outcomes"]
    assert outcome["ok"] is False
    [row] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [others_session["id"]])
    assert row["status"] == "scheduled"


async def test_history_is_append_only_replays_in_order_and_resets(api: httpx.AsyncClient, database: db.Db, unscripted: None) -> None:
    maya = await world.player("Maya Chen")
    session = await open_session(db.db, maya["userId"], "app")
    headers = {"authorization": f"Bearer {session['token']}"}
    requests = scripted([lambda req: [text_block("Hi Maya!")], lambda req: [text_block("You have nothing booked.")], lambda req: [text_block("Fresh start.")]])
    await _send(api, headers, "hello")
    await _send(api, headers, "what do I have?")
    assert [m["role"] for m in requests[1]["messages"]] == ["user", "assistant", "user"]
    assert requests[1]["messages"][1]["content"] == [text_block("Hi Maya!")]
    history = (await api.get(MESSAGES, headers=headers)).json()
    assert [m["text"] for m in history["messages"]] == ["hello", "Hi Maya!", "what do I have?", "You have nothing booked."]
    assert (await api.delete(MESSAGES, headers=headers)).status_code == 204
    assert (await api.get(MESSAGES, headers=headers)).json()["messages"] == []
    await _send(api, headers, "again")
    assert len(requests[2]["messages"]) == 1


async def test_a_new_message_declines_an_unconfirmed_proposal(api: httpx.AsyncClient, database: db.Db, unscripted: None) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    requests = scripted(
        [
            lambda req: [tool_block("t1", "cancelSession", {"sessionId": session["id"], "summary": "Cancel it"})],
            lambda req: [text_block("Confirm?")],
            lambda req: [text_block("OK, leaving it.")],
        ]
    )
    first = await _send(api, headers, "cancel")
    await _send(api, headers, "actually never mind")
    assert requests[2]["messages"][-1]["content"] == "(I didn't confirm the proposed changes.) actually never mind"
    denied = await api.post(f"/v1/assistant/actions/{first['pendingAction']['id']}/resolve", headers=headers, json={"decision": "confirm"})
    assert denied.status_code == 409, denied.text[:200]


async def test_a_dying_request_leaves_no_unanswered_tool_call(api: httpx.AsyncClient, database: db.Db, unscripted: None, monkeypatch: Any) -> None:
    coach, headers = await _coach_headers()
    lesson = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])

    async def broken(api: Any, operation: str, data: dict) -> Any:
        raise RuntimeError("database went away")

    monkeypatch.setattr("app.domains.assistant.service.assistant.describe_action", broken)
    requests = scripted(
        [
            lambda req: [tool_block("t1", "cancelSession", {"sessionId": session["id"], "summary": "Cancel it"})],
            lambda req: [text_block("Hi again.")],
        ]
    )
    dying = await api.post(MESSAGES, headers=headers, json={"text": "cancel tonight"})
    assert dying.status_code == 500, dying.text[:200]
    await _send(api, headers, "hello?")
    assert [m["role"] for m in requests[-1]["messages"]] == ["user", "user"]


async def test_reports_when_the_assistant_is_not_configured(api: httpx.AsyncClient, database: db.Db, unscripted: None, monkeypatch: Any) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    maya = await world.player("Maya Chen")
    session = await open_session(db.db, maya["userId"], "app")
    headers = {"authorization": f"Bearer {session['token']}"}
    failed = await api.post(MESSAGES, headers=headers, json={"text": "hi"})
    assert failed.status_code in (400, 409, 423, 500, 503), failed.text[:200]
    assert failed.json()["error"]["code"] == "unavailable"
    assert (await api.get(MESSAGES, headers=headers)).json()["enabled"] is False
