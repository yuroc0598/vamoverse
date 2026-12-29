import json
from typing import Any

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_session_thread, start_thread
from app.domains.connector.mcp.drafts import sign_draft
from app.domains.connector.mcp.tools import coach as coach_tools
from app.domains.connector.mcp.tools import hitter as hitter_tools
from app.domains.connector.mcp.tools import run as tool_run
from tests import world
from tests.connector.assistant import _deps
from tests.connector.tool_calls import audit_of, token_of


async def test_coach_message_send_marks_sent_via_and_audits(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    coach = await world.coach()
    token, _ = await token_of(coach)
    player = await world.player("Sam Student")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    deps = _deps()
    draft = await coach_tools.run_coach_tool(deps, "coach_message_draft", {"threadId": thread["threadId"], "body": "See you Saturday"}, {"token": token})
    assert draft["preview"]["body"] == "See you Saturday"
    sent = await coach_tools.run_coach_tool(
        deps,
        "coach_message_send",
        {"threadId": thread["threadId"], "body": "See you Saturday", "draftId": draft["draftId"]},
        {"token": token},
    )
    assert sent["messageId"]
    [row] = await db.db.query("SELECT body, sent_via AS via FROM messages WHERE id = $1", [sent["messageId"]])
    assert (row["body"], (row["via"] or "").split(":")[0]) == ("See you Saturday", "mcp")
    assert [r["tool"] for r in await audit_of(coach["userId"]) if r["status"] == "ok"] == [
        "coach_message_draft",
        "coach_message_send",
    ]


async def test_coach_draft_matrix(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    coach = await world.coach()
    token, _ = await token_of(coach)
    player = await world.player("Sam Student")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    thread_id = thread["threadId"]
    auth = {"token": token}
    deps = _deps()
    with pytest.raises(AppError) as missing:
        await coach_tools.run_coach_tool(deps, "coach_message_send", {"threadId": thread_id, "body": "hi"}, auth)
    assert (missing.value.details or {}).get("reason") == "invalid_input"
    user_id = coach["userId"]
    tampered = sign_draft("other-secret", {"threadId": thread_id, "userId": user_id, "body": "hi"})
    with pytest.raises(AppError) as bad_sig:
        await coach_tools.run_coach_tool(deps, "coach_message_send", {"threadId": thread_id, "body": "hi", "draftId": tampered}, auth)
    assert (bad_sig.value.details or {}).get("reason") == "draft_required"
    expired = sign_draft("test-draft-secret-0123456789abcdef", {"threadId": thread_id, "userId": user_id, "body": "hi"}, -1)
    with pytest.raises(AppError) as gone:
        await coach_tools.run_coach_tool(deps, "coach_message_send", {"threadId": thread_id, "body": "hi", "draftId": expired}, auth)
    assert (gone.value.details or {}).get("reason") == "draft_expired"
    exact = sign_draft("test-draft-secret-0123456789abcdef", {"threadId": thread_id, "userId": user_id, "body": "hi"})
    with pytest.raises(AppError) as changed:
        await coach_tools.run_coach_tool(deps, "coach_message_send", {"threadId": thread_id, "body": "hi!", "draftId": exact}, auth)
    assert (changed.value.details or {}).get("reason") == "draft_mismatch"


async def test_coach_send_capped_at_30_a_day_is_429(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    coach = await world.coach()
    token, _ = await token_of(coach)
    player = await world.player("Sam Student")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    await db.db.query(
        "INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status)"
        " SELECT 'asm-cap-' || g, NULL, $1, 'coach_message_send', 'messages.send', 'h', 'ok' FROM generate_series(1, 30) g",
        [coach["userId"]],
    )
    draft = sign_draft(
        "test-draft-secret-0123456789abcdef",
        {"threadId": thread["threadId"], "userId": coach["userId"], "body": "one more"},
    )
    with pytest.raises(AppError) as capped:
        await coach_tools.run_coach_tool(
            _deps(),
            "coach_message_send",
            {"threadId": thread["threadId"], "body": "one more", "draftId": draft},
            {"token": token},
        )
    assert capped.value.code == "rate_limited"


async def test_coach_draft_refuses_foreign_and_missing_threads(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    player = await world.player("Sam Student")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=coach["providerId"]))
    stranger = await world.coach("Zee Other")
    stoken, _ = await token_of(stranger)
    with pytest.raises(AppError) as foreign:
        await coach_tools.run_coach_tool(_deps(), "coach_message_draft", {"threadId": thread["threadId"], "body": "hi"}, {"token": stoken})
    assert foreign.value.code in ("not_found", "forbidden")
    with pytest.raises(AppError) as missing:
        await coach_tools.run_coach_tool(_deps(), "coach_message_draft", {"threadId": "thr_nope", "body": "hi"}, {"token": token})
    assert missing.value.code == "not_found"


async def _player_thread(database: db.Db) -> tuple[Any, Any, str]:
    coach = await world.coach()
    player = await world.player()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])
    token, verified = await token_of(player)
    started = await tool_run.run_tool(_deps(), verified, token, "player_message_start", {"providerId": coach["providerId"]})

    return player, (token, verified), json.loads(started["ok"])["threadId"]


async def test_player_message_send_marks_sent_via(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    _, (token, verified), thread_id = await _player_thread(database)
    deps = _deps()

    draft = json.loads((await tool_run.run_tool(deps, verified, token, "player_message_draft", {"threadId": thread_id, "body": "See you!"}))["ok"])
    sent = json.loads(
        (await tool_run.run_tool(deps, verified, token, "player_message_send", {"threadId": thread_id, "body": "See you!", "draftToken": draft["draftToken"]}))[
            "ok"
        ]
    )
    [row] = await db.db.query("SELECT body, sent_via AS via FROM messages WHERE id = $1", [sent["messageId"]])
    assert row["body"] == "See you!"
    assert (row["via"] or "").startswith("mcp:")


async def test_player_draft_matrix(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    _, (token, verified), thread_id = await _player_thread(database)
    deps = _deps()
    missing = await tool_run.run_tool(deps, verified, token, "player_message_send", {"threadId": thread_id, "body": "x", "draftToken": "garbage"})
    assert isinstance(missing.get("playerError"), AppError)
    assert (missing["playerError"].details or {}).get("reason") == "draft_required"

    draft = json.loads((await tool_run.run_tool(deps, verified, token, "player_message_draft", {"threadId": thread_id, "body": "hello"}))["ok"])
    changed = await tool_run.run_tool(
        deps, verified, token, "player_message_send", {"threadId": thread_id, "body": "hello!", "draftToken": draft["draftToken"]}
    )
    assert isinstance(changed.get("playerError"), AppError)
    expired = sign_draft("test-draft-secret-0123456789abcdef", {"threadId": thread_id, "userId": verified["userId"], "body": "hello"}, -1)
    old = await tool_run.run_tool(deps, verified, token, "player_message_send", {"threadId": thread_id, "body": "hello", "draftToken": expired})
    assert isinstance(old.get("playerError"), AppError)
    assert (old["playerError"].details or {}).get("reason") == "draft_expired"


async def test_player_thread_starts_for_stranger_but_refuses_foreign_draft(database: db.Db) -> None:
    coach = await world.coach()
    player = await world.player()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])
    stranger = await world.player("Stranger Person")
    stoken, sverified = await token_of(stranger)
    started = await tool_run.run_tool(_deps(), sverified, stoken, "player_message_start", {"providerId": coach["providerId"]})
    others = await db.db.query("SELECT id FROM conversations WHERE id <> $1", [json.loads(started["ok"])["threadId"]])
    assert others
    for thread in others:
        drafted = await tool_run.run_tool(_deps(), sverified, stoken, "player_message_draft", {"threadId": thread["id"], "body": "hi"})
        assert isinstance(drafted.get("playerError"), AppError)
        assert drafted["playerError"].code == "not_found"


async def test_parent_message_send_marks_sent_via(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")

    coach = await world.coach()
    parent = await world.player("Pat Parent")
    await world.junior(parent, "Noah Kim", 2016)
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(parent, session["id"])
    token, verified = await token_of(parent)
    deps = _deps()
    started = json.loads((await tool_run.run_tool(deps, verified, token, "parent_message_start", {"providerId": coach["providerId"]}))["ok"])
    draft = json.loads(
        (await tool_run.run_tool(deps, verified, token, "parent_message_draft", {"threadId": started["threadId"], "body": "Noah is sick"}))["ok"]
    )
    sent = json.loads(
        (
            await tool_run.run_tool(
                deps, verified, token, "parent_message_send", {"threadId": started["threadId"], "body": "Noah is sick", "draftToken": draft["draftToken"]}
            )
        )["ok"]
    )
    [row] = await db.db.query("SELECT body, sent_via AS via FROM messages WHERE id = $1", [sent["messageId"]])
    assert row["body"] == "Noah is sick"
    assert (row["via"] or "").startswith("mcp:")


async def test_parent_draft_matrix(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")

    coach = await world.coach()
    parent = await world.player("Pat Parent")
    await world.junior(parent, "Noah Kim", 2016)
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(parent, session["id"])
    token, verified = await token_of(parent)
    deps = _deps()
    started = json.loads((await tool_run.run_tool(deps, verified, token, "parent_message_start", {"providerId": coach["providerId"]}))["ok"])
    thread_id = started["threadId"]
    draft = json.loads((await tool_run.run_tool(deps, verified, token, "parent_message_draft", {"threadId": thread_id, "body": "hello"}))["ok"])
    changed = await tool_run.run_tool(
        deps, verified, token, "parent_message_send", {"threadId": thread_id, "body": "hello?", "draftToken": draft["draftToken"]}
    )
    assert isinstance(changed.get("playerError"), AppError)
    expired = sign_draft("test-draft-secret-0123456789abcdef", {"threadId": thread_id, "userId": verified["userId"], "body": "hello"}, -1)
    old = await tool_run.run_tool(deps, verified, token, "parent_message_send", {"threadId": thread_id, "body": "hello", "draftToken": expired})
    assert isinstance(old.get("playerError"), AppError)
    assert (old["playerError"].details or {}).get("reason") == "draft_expired"


async def test_hitter_message_send_marks_sent_via(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    hitter = await world.coach("Hit Pat")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    token, _ = await token_of(hitter)
    player = await world.player("Sam Student")
    made = await world.lesson(hitter, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=hitter["providerId"]))
    deps = _deps()
    auth = {"token": token}
    draft = await hitter_tools.run_hitter_tool(deps, "hitter_message_draft", {"threadId": thread["threadId"], "body": "Courts open"}, auth)
    sent = await hitter_tools.run_hitter_tool(
        deps, "hitter_message_send", {"threadId": thread["threadId"], "body": "Courts open", "draftId": draft["draftId"]}, auth
    )
    [row] = await db.db.query("SELECT body, sent_via AS via FROM messages WHERE id = $1", [sent["messageId"]])
    assert row["body"] == "Courts open"
    assert (row["via"] or "").startswith("mcp:")


async def test_hitter_draft_tamper_is_rejected(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("MCP_DRAFT_SECRET", "test-draft-secret-0123456789abcdef")
    hitter = await world.coach("Hit Pat")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    token, verified = await token_of(hitter)
    player = await world.player("Sam Student")
    made = await world.lesson(hitter, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread = await start_thread(db.db, player, StartThread(provider_id=hitter["providerId"]))
    auth = {"token": token}
    tampered = sign_draft("other-secret", {"threadId": thread["threadId"], "userId": verified["userId"], "body": "hi"})
    with pytest.raises(AppError) as caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_message_send", {"threadId": thread["threadId"], "body": "hi", "draftId": tampered}, auth)
    assert (caught.value.details or {}).get("reason") == "draft_required"
    exact = sign_draft("test-draft-secret-0123456789abcdef", {"threadId": thread["threadId"], "userId": verified["userId"], "body": "hi"})
    with pytest.raises(AppError) as changed:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_message_send", {"threadId": thread["threadId"], "body": "changed", "draftId": exact}, auth)
    assert (changed.value.details or {}).get("reason") == "draft_mismatch"


async def test_hitter_lists_threads(database: db.Db) -> None:

    coach = await world.coach("Sam Threads")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    token, _ = await token_of(coach)
    player = await world.player("Thread Fan")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])

    thread_id = await start_session_thread(db.db, player, session["id"])
    out = await hitter_tools.run_hitter_tool(_deps(), "hitter_messages", {}, {"token": token})
    assert thread_id in [t["id"] for t in out["threads"]]
