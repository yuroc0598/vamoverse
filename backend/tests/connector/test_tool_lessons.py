import json
from typing import Any

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.availability.schemas import AvailabilityAdd
from app.domains.availability.service.open import open_availability
from app.domains.availability.service.write import add_availability
from app.domains.connector.mcp.tools import coach as coach_tools
from app.domains.connector.mcp.tools import hitter as hitter_tools
from app.domains.connector.mcp.tools import run as tool_run
from tests import world
from tests.connector.assistant import _deps
from tests.connector.tool_calls import audit_of, token_of


async def test_coach_schedule_lists_sessions_with_seats(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    out = await coach_tools.run_coach_tool(_deps(), "coach_schedule_list", {}, {"token": token})
    found = [s for s in out["sessions"] if s["sessionId"] == session["id"]]
    assert found and found[0]["capacity"] == 4 and found[0]["seatsTaken"] == 0 and found[0]["waitlistCount"] == 0


async def test_coach_students_lists_after_booking(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    player = await world.player("Sam Student")
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])
    out = await coach_tools.run_coach_tool(_deps(), "coach_students_list", {}, {"token": token})
    assert "Sam Student" in [c["playerName"] for c in out["clients"]]


async def test_coach_open_slots_refuses_ranges_over_42_days(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    out = await coach_tools.run_coach_tool(_deps(), "coach_open_slots", {"from": world.in_days(1), "to": world.in_days(7)}, {"token": token})
    assert len(out["days"]) == 7
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_open_slots", {"from": world.in_days(1), "to": world.in_days(60)}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("bad_request", "range_too_wide")


async def test_parent_children_hides_ids(database: db.Db) -> None:
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Noah Kim", 2016)
    token, verified = await token_of(parent)
    out = await tool_run.run_tool(_deps(), verified, token, "parent_children", {})
    assert isinstance(out.get("ok"), str)

    children = json.loads(out["ok"])["children"]
    found = [c for c in children if c.get("playerId") == kid["id"]]
    assert found and found[0]["junior"] is True
    for child in children:
        assert "userId" not in child and "guardianUserId" not in child and "guardian_user_id" not in child


async def test_parent_book_for_unmanaged_child_is_403_and_audited(database: db.Db) -> None:
    coach = await world.coach()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    first = await world.player("Dave Parent")
    await world.junior(first, "Noah Kim", 2016)
    other = await world.player("Erin Parent")
    await world.junior(other, "Mia Kim", 2015)
    [kid] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL", [first["userId"]])
    token, verified = await token_of(other)
    out = await tool_run.run_tool(_deps(), verified, token, "parent_book_for_child", {"playerId": kid["id"], "sessionId": session["id"]})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "not_your_child"
    assert await audit_of(other["userId"]) == [{"tool": "parent_book_for_child", "status": "denied", "reason": "not_your_child"}]


async def test_player_cancel_of_another_booking_is_403(database: db.Db) -> None:
    coach = await world.coach()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    maya = await world.player()
    dave = await world.player("Dave Other")
    booked = await world.booked(maya, session["id"])
    token, verified = await token_of(dave)
    out = await tool_run.run_tool(_deps(), verified, token, "player_cancel_booking", {"bookingId": booked["booking"]["id"]})
    assert isinstance(out.get("playerError"), AppError)
    assert (out["playerError"].details or {}).get("reason") == "not_your_booking"


async def test_coach_availability_set_replaces_week_and_returns_before_after(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    out = await coach_tools.run_coach_tool(
        _deps(),
        "coach_availability_set",
        {
            "hours": [
                {"weekday": 1, "startTime": "09:00", "endTime": "12:00"},
                {"weekday": 3, "startTime": "14:00", "endTime": "18:00"},
            ],
            "gapMinutes": 15,
        },
        {"token": token},
    )
    assert out["before"]["hours"] == []
    assert out["after"]["gapMinutes"] == 15
    assert [h["weekday"] for h in out["after"]["hours"]] == [1, 3]


async def test_coach_lesson_reschedule_moves_and_requires_a_change(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    auth = {"token": token}
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    out = await coach_tools.run_coach_tool(_deps(), "coach_lesson_reschedule", {"sessionId": session["id"], "date": world.in_days(4)}, auth)
    assert (out["sessionId"], out["moved"], out["notifiedCount"]) == (session["id"], True, 0)
    with pytest.raises(AppError) as empty:
        await coach_tools.run_coach_tool(_deps(), "coach_lesson_reschedule", {"sessionId": session["id"]}, auth)
    assert (empty.value.details or {}).get("reason") == "invalid_input"
    with pytest.raises(AppError) as price:
        await coach_tools.run_coach_tool(_deps(), "coach_lesson_reschedule", {"sessionId": session["id"], "date": world.in_days(4), "priceCents": 100}, auth)
    assert (price.value.details or {}).get("reason") == "invalid_input"


async def test_coach_lesson_reschedule_refuses_foreign_sessions(database: db.Db) -> None:
    coach = await world.coach()
    token, _ = await token_of(coach)
    other = await world.coach("Zee Other")
    made = await world.lesson(other, capacity=4)
    [foreign] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    with pytest.raises(AppError) as caught:
        await coach_tools.run_coach_tool(_deps(), "coach_lesson_reschedule", {"sessionId": foreign["id"], "date": world.in_days(4)}, {"token": token})
    assert caught.value.code == "not_found"


async def test_hitter_availability_refuses_ranges_over_42_days(database: db.Db) -> None:
    hitter = await world.coach("Hit Pat")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    token, _ = await token_of(hitter)
    out = await hitter_tools.run_hitter_tool(_deps(), "hitter_availability", {"from": world.in_days(1), "to": world.in_days(3)}, {"token": token})
    assert len(out["days"]) == 3
    with pytest.raises(AppError) as caught:
        await hitter_tools.run_hitter_tool(_deps(), "hitter_availability", {"from": world.in_days(1), "to": world.in_days(60)}, {"token": token})
    assert (caught.value.code, (caught.value.details or {}).get("reason")) == ("bad_request", "range_too_wide")


async def test_hitter_hours_set_replaces_week(database: db.Db) -> None:
    hitter = await world.coach("Hit Pat")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    token, _ = await token_of(hitter)
    out = await hitter_tools.run_hitter_tool(
        _deps(),
        "hitter_hours_set",
        {"hours": [{"weekday": 2, "startTime": "10:00", "endTime": "12:00"}]},
        {"token": token},
    )
    assert out["before"]["hours"] == []
    assert [h["weekday"] for h in out["after"]["hours"]] == [2]


async def _slotted_coach() -> tuple[Any, str]:

    coach = await world.coach("Coach Slots")
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 60, rate_hitting_cents = 5000,"
        " timezone = 'America/Los_Angeles', gap_minutes = 0, venmo_handle = 'alex-tennis', safety_status = 'verified' WHERE id = $1",
        [coach["providerId"]],
    )
    await db.db.query(
        "INSERT INTO courts (id, provider_id, name) VALUES ($1, $2, 'Acorn Park')",
        [f"crt_{coach['providerId'][4:]}", coach["providerId"]],
    )
    day = world.in_days(3)
    [rev] = await db.db.query("SELECT availability_revision AS revision FROM providers WHERE id = $1", [coach["providerId"]])
    await add_availability(
        coach["providerId"],
        AvailabilityAdd.model_validate(
            {
                "date": day,
                "startsAt": f"{day}T16:00:00Z",
                "endsAt": f"{day}T20:00:00Z",
                "recurrence": "once",
                "court": {"mode": "default"},
                "revision": rev["revision"],
                "role": "private",
            }
        ),
    )
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    return coach, row["slug"]


async def test_player_reads_open_slots_with_slot_tokens(database: db.Db) -> None:
    _coach, slug = await _slotted_coach()
    player = await world.player()
    token, verified = await token_of(player)
    out = await tool_run.run_tool(_deps(), verified, token, "player_open_slots", {"slug": slug, "role": "private", "from": world.in_days(3), "days": 1})

    days = json.loads(out["ok"])["days"]
    assert len(days[0]["slots"]) > 0
    assert isinstance(days[0]["slots"][0]["slotToken"], str)


async def test_player_books_a_listed_session_and_cancels_it(database: db.Db) -> None:
    coach = await world.coach()
    made = await world.lesson(coach, capacity=4)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    player = await world.player()
    token, verified = await token_of(player)

    booked = json.loads((await tool_run.run_tool(_deps(), verified, token, "player_book_session", {"sessionId": session["id"], "useCredit": False}))["ok"])
    assert booked["booking"]["id"]
    mine = json.loads((await tool_run.run_tool(_deps(), verified, token, "player_lessons", {"scope": "upcoming"}))["ok"])
    assert booked["booking"]["id"] in [b["id"] for b in mine]
    cancelled = json.loads((await tool_run.run_tool(_deps(), verified, token, "player_cancel_booking", {"bookingId": booked["booking"]["id"]}))["ok"])
    assert cancelled["summary"]


async def test_player_books_an_open_slot_token(database: db.Db) -> None:
    _coach, slug = await _slotted_coach()
    player = await world.player()
    token, verified = await token_of(player)

    open_slots = json.loads(
        (await tool_run.run_tool(_deps(), verified, token, "player_open_slots", {"slug": slug, "role": "private", "from": world.in_days(3), "days": 1}))["ok"]
    )
    booked = json.loads(
        (
            await tool_run.run_tool(
                _deps(),
                verified,
                token,
                "player_book_slot",
                {"slotToken": open_slots["days"][0]["slots"][0]["slotToken"], "method": "venmo", "useCredit": False},
            )
        )["ok"]
    )
    assert booked["booking"]["id"]


async def test_parent_books_a_session_and_an_open_slot_for_a_managed_child_then_cancels(database: db.Db) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    made = await world.lesson(coach, capacity=4, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Noah Kim", 2016)
    token, verified = await token_of(parent)

    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    booked = json.loads(
        (await tool_run.run_tool(_deps(), verified, token, "parent_book_for_child", {"playerId": kid["id"], "sessionId": session["id"], "useCredit": False}))[
            "ok"
        ]
    )
    assert booked["booking"]["id"]
    mine = json.loads((await tool_run.run_tool(_deps(), verified, token, "parent_child_lessons", {"scope": "upcoming"}))["ok"])
    assert booked["booking"]["id"] in [b["id"] for b in mine]
    cancelled = json.loads((await tool_run.run_tool(_deps(), verified, token, "parent_cancel_for_child", {"bookingId": booked["booking"]["id"]}))["ok"])
    assert cancelled["summary"]
    _slotted, slug = await _slotted_coach()

    open_slots = await open_availability(db.db, None, slug, "private", world.in_days(3), 1)
    by_slot = json.loads(
        (
            await tool_run.run_tool(
                _deps(),
                verified,
                token,
                "parent_book_for_child",
                {"playerId": kid["id"], "slotToken": open_slots["days"][0]["slots"][0]["slotToken"], "method": "venmo", "useCredit": False},
            )
        )["ok"]
    )
    assert by_slot["booking"]["id"]


async def test_hitter_lists_sessions_empty_then_after_a_series(database: db.Db) -> None:

    coach = await world.coach("Sam Hitter")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    token, _ = await token_of(coach)
    out = await hitter_tools.run_hitter_tool(_deps(), "hitter_sessions", {}, {"token": token})
    assert out["sessions"] == []
    await world.lesson(coach, capacity=2, kind="hitting")
    out = await hitter_tools.run_hitter_tool(_deps(), "hitter_sessions", {}, {"token": token})
    assert len(out["sessions"]) > 0


async def test_hitter_adds_and_blocks_a_slot(database: db.Db) -> None:

    coach = await world.coach("Sam Slots")
    await db.db.query(
        "UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000,"
        " timezone = 'America/Los_Angeles', gap_minutes = 0 WHERE id = $1",
        [coach["providerId"]],
    )
    token, _ = await token_of(coach)
    await db.db.query("INSERT INTO courts (id, provider_id, name) VALUES ($1, $2, 'Studio')", [f"crt_{coach['providerId'][4:]}", coach["providerId"]])
    day = world.in_days(5)
    added = await hitter_tools.run_hitter_tool(
        _deps(),
        "hitter_time_add",
        {"date": day, "startsAt": f"{day}T20:00:00Z", "endsAt": f"{day}T21:00:00Z", "recurrence": "once"},
        {"token": token},
    )
    assert day in [d["date"] for d in added["days"]]
    blocked = await hitter_tools.run_hitter_tool(
        _deps(),
        "hitter_time_block",
        {"date": day, "startsAt": f"{day}T22:00:00Z", "endsAt": f"{day}T23:00:00Z", "recurrence": "once"},
        {"token": token},
    )
    assert blocked["revision"] > added["revision"]
