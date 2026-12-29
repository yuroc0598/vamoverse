import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.connector.mcp.audit import log_tool_call
from app.domains.connector.mcp.tools import catalog
from app.domains.connector.mcp.tools import coach as coach_tools
from app.domains.connector.mcp.tools import hitter as hitter_tools
from app.domains.connector.mcp.tools import parent as parent_tools
from app.domains.connector.mcp.tools import player as player_tools
from app.domains.connector.mcp.tools import run as tool_run
from tests import world
from tests.connector.assistant import _deps
from tests.connector.tool_calls import audit_of, token_of

TOOLS = {
    "coach": "availability_set lesson_create lesson_reschedule message_draft message_send messages_list open_slots schedule_list"
    " students_list time_add time_block",
    "hitter": "availability hours_set message_draft message_send messages sessions time_add time_block",
    "player": "balance book_session book_slot cancel_booking coach_threads lessons message_draft message_send message_start open_slots",
    "parent": "balance book_for_child cancel_for_child child_lessons children coach_threads message_draft message_send message_start",
}


def test_an_assistant_has_exactly_these_tools_none_that_deletes_or_moves_money() -> None:
    found = {
        "coach": coach_tools.coach_tool_roles,
        "hitter": hitter_tools.hitter_tool_roles,
        "player": player_tools.player_handlers,
        "parent": parent_tools.parent_handlers,
    }
    assert {who: " ".join(sorted(name.removeprefix(f"{who}_") for name in names)) for who, names in found.items()} == TOOLS
    assert set(coach_tools.coach_tool_roles) == set(coach_tools._COACH_RUNNERS) and set(hitter_tools.hitter_tool_roles) == set(hitter_tools._HITTER_RUNNERS)
    assert all(roles == ["coach"] for roles in coach_tools.coach_tool_roles.values())
    assert all(roles == ["hitter"] for roles in hitter_tools.hitter_tool_roles.values())


async def test_coach_unknown_tool_is_404(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_delete_everything", {}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("not_found", "unknown_tool")


async def test_hitter_unknown_tool_is_404(database: db.Db) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    token, _ = await token_of(coach)
    with pytest.raises(AppError) as caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_delete_everything", {}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("not_found", "unknown_tool")


def test_coach_availability_set_says_it_replaces_the_week() -> None:
    assert "REPLACES THE WHOLE WEEK" in coach_tools.COACH_AVAILABILITY_SET_DESC


async def test_hitter_hours_set_says_it_replaces_the_week() -> None:
    assert "REPLACES THE WHOLE WEEK" in hitter_tools.HITTER_HOURS_SET_DESC


def test_tool_schemas_reject_unknown_fields_and_oversize_bodies() -> None:

    send = catalog.VALIDATION_SCHEMAS["player_message_send"]
    _, issues = send.run({"threadId": "t", "body": "hi", "draftToken": "d", "waiveFee": True})
    assert issues
    _, big = send.run({"threadId": "t", "body": "x" * 4001, "draftToken": "d"})
    assert big
    book = catalog.VALIDATION_SCHEMAS["player_book_session"]
    _, ids = book.run({"sessionId": "s", "playerIds": ["x"]})
    assert ids
    cancel = catalog.VALIDATION_SCHEMAS["player_cancel_booking"]
    _, fee = cancel.run({"bookingId": "b", "waiveFee": True})
    assert fee
    pbook = catalog.VALIDATION_SCHEMAS["parent_book_for_child"]
    _, both = pbook.run({"playerId": "p", "sessionId": "s", "slotToken": "t" * 20})
    assert both
    _, neither = pbook.run({"playerId": "p"})
    assert neither
    pcancel = catalog.VALIDATION_SCHEMAS["parent_cancel_for_child"]
    _, pfee = pcancel.run({"bookingId": "b", "waiveFee": True})
    assert pfee


async def test_coach_tool_without_token_is_401(database: db.Db) -> None:
    with pytest.raises(AppError) as missing:
        await coach_tools.run_coach_tool(_deps(), "coach_schedule_list", {}, None)
    assert missing.value.code == "unauthorized"
    with pytest.raises(AppError) as garbage:
        await coach_tools.run_coach_tool(_deps(), "coach_schedule_list", {}, {"token": "garbage"})
    assert garbage.value.code == "unauthorized"


async def test_coach_write_on_read_only_grant_is_403_and_audited(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach, "read")
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_availability_set", {"hours": []}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("forbidden", "insufficient_scope")
    assert await audit_of(coach["userId"]) == [{"tool": "coach_availability_set", "status": "denied", "reason": "missing_scope:write"}]


async def test_hitter_write_on_read_only_grant_is_403(database: db.Db) -> None:
    hitter = await world.coach("Hit Pat")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    token, _ = await token_of(hitter, "read")
    with pytest.raises(AppError) as caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_hours_set", {"hours": []}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("forbidden", "insufficient_scope")


async def test_player_write_on_read_only_grant_is_403(database: db.Db) -> None:
    coach = await world.coach()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    player = await world.player()
    token, verified = await token_of(player, "read")
    out = await tool_run.run_tool(_deps(), verified, token, "player_book_session", {"sessionId": session["id"]})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "insufficient_scope"


async def test_parent_write_on_read_only_grant_is_403(database: db.Db) -> None:
    coach = await world.coach()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Noah Kim", 2016)
    token, verified = await token_of(parent, "read")
    out = await tool_run.run_tool(_deps(), verified, token, "parent_book_for_child", {"playerId": kid["id"], "sessionId": session["id"]})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "insufficient_scope"


async def test_coach_tool_refuses_players_with_wrong_role(database: db.Db) -> None:
    player = await world.player()
    token, _ = await token_of(player)
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_schedule_list", {}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("forbidden", "wrong_role")
    assert await audit_of(player["userId"]) == [{"tool": "coach_schedule_list", "status": "denied", "reason": "wrong_role"}]


async def test_coach_tool_refuses_minors(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    await db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [coach["userId"]])
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_schedule_list", {}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("forbidden", "minor_consent_required")


async def test_hitter_tools_refuse_coach_only_providers_and_players(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    with pytest.raises(AppError) as caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_sessions", {}, {"token": token})
    assert (caught.value.details or {}).get("reason") == "wrong_role"
    player = await world.player()
    ptoken, _ = await token_of(player)
    with pytest.raises(AppError) as player_caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_sessions", {}, {"token": ptoken})
    assert (player_caught.value.details or {}).get("reason") == "wrong_role"


async def test_player_tool_refuses_coach_role_with_audit(database: db.Db) -> None:
    coach = await world.coach()
    token, verified = await token_of(coach)
    out = await tool_run.run_tool(_deps(), verified, token, "player_lessons", {"scope": "upcoming"})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "wrong_role"
    assert await audit_of(coach["userId"]) == [{"tool": "player_lessons", "status": "denied", "reason": "wrong_role"}]


async def test_parent_tool_refuses_non_parents_with_audit(database: db.Db) -> None:
    player = await world.player()
    token, verified = await token_of(player)
    out = await tool_run.run_tool(_deps(), verified, token, "parent_children", {})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "wrong_role"
    assert await audit_of(player["userId"]) == [{"tool": "parent_children", "status": "denied", "reason": "wrong_role"}]


async def test_player_reads_empty_state_and_audits_ok(database: db.Db) -> None:
    player = await world.player()
    token, verified = await token_of(player)
    deps = _deps()
    assert await tool_run.run_tool(deps, verified, token, "player_lessons", {"scope": "upcoming"}) == {"ok": "[]"}
    assert await tool_run.run_tool(deps, verified, token, "player_coach_threads", {}) == {"ok": "[]"}
    assert [r["status"] for r in await audit_of(player["userId"])] == ["ok", "ok"]


async def test_scoped_call_audits_ok_with_the_grant_key(database: db.Db) -> None:

    player = await world.player()
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'coachapp', 'CoachApp', '{read,write}', '{player}')",
        [player["userId"]],
    )
    token, verified = await token_of(player)
    out = await tool_run.run_tool(_deps(), verified, token, "player_lessons", {"scope": "upcoming"})
    assert out["ok"] == "[]"
    await log_tool_call(db.db, verified, "ok", tool="schedule.read", command="sessions.list", input={"a": 1})
    [row] = await db.db.query("SELECT grant_id AS grant, status FROM assistant_audit_log WHERE user_id = $1 AND tool = 'schedule.read'", [player["userId"]])
    assert row["status"] == "ok"
    assert isinstance(row["grant"], str) and row["grant"]


async def test_coach_writes_capped_at_60_an_hour_is_429(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    await db.db.query(
        "INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status)"
        " SELECT 'asm-wcap-' || g, NULL, $1, 'coach_availability_set', 'hours.set', 'h', 'ok' FROM generate_series(1, 60) g",
        [coach["userId"]],
    )
    with pytest.raises(AppError) as capped:
        await coach_tools.run_coach_tool(_deps(), "coach_availability_set", {"hours": []}, {"token": token})
    assert capped.value.code == "rate_limited"
