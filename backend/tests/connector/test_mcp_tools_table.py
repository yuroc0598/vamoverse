import json
from typing import Any

from app.core import db, ids
from app.domains.accounts.family_schemas import OnboardingData
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.onboarding import complete_onboarding
from app.domains.accounts.types import Actor
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_thread
from app.domains.connector.mcp.tools import run as tool_run
from app.domains.connector.mcp.tools.catalog import TOOL_KINDS, register_all_tools
from tests import world
from tests.connector.test_assistant_flow import _client as _http_client
from tests.connector.test_assistant_flow import _deps, _oauth_user, _register, _tokens, _verified


async def _onboarded(name: str, picks: dict[str, Any]) -> Actor:
    number = _onboarded.count = getattr(_onboarded, "count", 900) + 1
    made = await ensure_actor(db.db, {"id": ids.new_id("usr"), "email": f"connector{number}@example.com", "name": name})
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"], f"+1415555{number:04}"])
    answers = OnboardingData.model_validate({"displayName": name, "adult": True, **picks})
    actor = await load_actor(db.db, made["userId"])
    assert actor is not None
    return (await complete_onboarding(db.db, actor, answers, None))["actor"]


async def _token(client: Any, actor: Actor) -> tuple[str, dict[str, Any]]:
    await _oauth_user(actor)
    client_id, _ = await _register(client)
    body = await _tokens(client, client_id, actor, "read write")
    token = body["access_token"]
    return token, await _verified(token)


def _ok(outcome: Any) -> Any:
    assert isinstance(outcome, dict) and "ok" in outcome, outcome
    return json.loads(outcome["ok"])


def _plain_error(outcome: Any) -> str:
    assert isinstance(outcome, dict), outcome
    if "isError" in outcome:
        return str(outcome["isError"])
    if "playerError" in outcome:
        error = outcome["playerError"]
        return f"{getattr(error, 'code', '?')}: {error}"
    raise AssertionError(f"expected a plain error, got {outcome}")


async def test_connector_tools_success_and_wrong_id(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    hitter = await _onboarded("Hilary Hitter", {"playsTennis": False, "offersCoaching": False, "offersHitting": True})
    await db.db.query("UPDATE providers SET pay_setup_at = now(), takes_cash = true WHERE id = $1", [hitter["providerId"]])
    maya = await world.player()
    pat = await world.player("Pat Parent")
    await world.junior(pat, "Mia Kid", 2015)
    made = await world.lesson(coach, audience="all")
    [session_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    session_id = session_row["id"]
    await world.camp(coach)
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    [hitter_slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [hitter["providerId"]])
    booked = await world.booked(maya, session_id)
    booking_id = booked["booking"]["id"]
    thread = await start_thread(db.db, maya, StartThread(provider_id=coach["providerId"]))
    thread_id = thread["threadId"]
    day = world.in_days(7)

    async def _fresh_token(actor: Actor) -> tuple[str, dict[str, Any]]:
        async with await _http_client() as actor_client:
            return await _token(actor_client, actor)

    coach_token, coach_v = await _fresh_token(coach)
    hitter_token, hitter_v = await _fresh_token(hitter)
    maya_token, maya_v = await _fresh_token(maya)
    pat_token, pat_v = await _fresh_token(pat)
    ctx: dict[str, Any] = {}

    table: list[tuple[str, str, Any, Any, Any, Any]] = [
        (
            "coach_availability_set",
            coach_token,
            coach_v,
            lambda: {"hours": [{"weekday": 1, "startTime": "09:00", "endTime": "12:00"}], "gapMinutes": 0},
            lambda out: _ok(out)["after"],
            {"hours": [{"weekday": 9, "startTime": "09:00", "endTime": "12:00"}]},
        ),
        ("coach_schedule_list", coach_token, coach_v, lambda: {"days": 30}, lambda out: list(_ok(out)["sessions"]), {"days": 999}),
        (
            "coach_students_list",
            coach_token,
            coach_v,
            dict,
            lambda out: [c for c in _ok(out)["clients"] if c["playerName"] == "Maya Chen"] or (_ for _ in ()).throw(AssertionError(f"Maya missing: {out}")),
            {"booked": "yes"},
        ),
        (
            "coach_open_slots",
            coach_token,
            coach_v,
            lambda: {"from": world.in_days(0), "to": day, "role": "private"},
            lambda out: [o for d in _ok(out)["days"] for o in d.get("occurrences", [])] or (_ for _ in ()).throw(AssertionError(f"no hours: {out}")),
            {"from": day, "to": world.in_days(0)},
        ),
        (
            "coach_lesson_create",
            coach_token,
            coach_v,
            lambda: {"kind": "group", "title": "MCP Group", "capacity": 4, "startDate": world.in_days(9), "startTime": "18:00", "durationMinutes": 60},
            lambda out: ctx.update(session2=_ok(out)["offeringId"]) or True,
            {"kind": "group", "title": "No cap", "startDate": world.in_days(9), "startTime": "18:00", "durationMinutes": 60},
        ),
        (
            "coach_lesson_reschedule",
            coach_token,
            coach_v,
            lambda: {"sessionId": session_id, "startTime": "19:00"},
            lambda out: _ok(out)["moved"] is True,
            {"sessionId": "ses_doesnotexist00", "startTime": "19:00"},
        ),
        (
            "coach_time_add",
            coach_token,
            coach_v,
            lambda: {"date": day, "startsAt": f"{day}T09:00:00Z", "endsAt": f"{day}T10:00:00Z", "recurrence": "once", "role": "private"},
            lambda out: _ok(out),
            {"date": day, "startsAt": "not-a-time", "endsAt": f"{day}T10:00:00Z", "recurrence": "once"},
        ),
        (
            "coach_time_block",
            coach_token,
            coach_v,
            lambda: {"date": day, "startsAt": f"{day}T11:00:00Z", "endsAt": f"{day}T12:00:00Z", "recurrence": "once", "note": "Dentist"},
            lambda out: _ok(out),
            {"date": "12-40-99", "startsAt": f"{day}T11:00:00Z", "endsAt": f"{day}T12:00:00Z", "recurrence": "once"},
        ),
        (
            "coach_messages_list",
            coach_token,
            coach_v,
            dict,
            lambda out: _ok(out)["threads"] or (_ for _ in ()).throw(AssertionError(f"no threads: {out}")),
            {"unexpected": True},
        ),
        (
            "coach_message_draft",
            coach_token,
            coach_v,
            lambda: {"threadId": thread_id, "body": "See you at 7!"},
            lambda out: ctx.update(coach_draft=_ok(out)["draftId"]) or True,
            {"threadId": "thr_doesnotexist00", "body": "hi"},
        ),
        (
            "coach_message_send",
            coach_token,
            coach_v,
            lambda: {"threadId": thread_id, "body": "See you at 7!", "draftId": ctx["coach_draft"]},
            lambda out: ctx.update(coach_msg=_ok(out)["messageId"]) or True,
            {"threadId": thread_id, "body": "See you at 7!", "draftId": "garbage"},
        ),
        (
            "hitter_hours_set",
            hitter_token,
            hitter_v,
            lambda: {"hours": [{"weekday": 2, "startTime": "10:00", "endTime": "14:00"}], "gapMinutes": 0},
            lambda out: _ok(out)["after"],
            {"hours": [{"weekday": 9, "startTime": "10:00", "endTime": "14:00"}]},
        ),
        ("hitter_sessions", hitter_token, hitter_v, lambda: {"days": 30}, lambda out: _ok(out), {"days": -5}),
        (
            "hitter_availability",
            hitter_token,
            hitter_v,
            lambda: {"from": world.in_days(0), "to": day},
            lambda out: _ok(out)["days"],
            {"from": "yesterday", "to": day},
        ),
        (
            "hitter_time_add",
            hitter_token,
            hitter_v,
            lambda: {"date": day, "startsAt": f"{day}T10:00:00Z", "endsAt": f"{day}T11:00:00Z", "recurrence": "once", "role": "hitting"},
            lambda out: _ok(out),
            {"date": day, "startsAt": f"{day}T10:00:00Z", "endsAt": f"{day}T11:00:00Z", "recurrence": "sometimes"},
        ),
        (
            "hitter_time_block",
            hitter_token,
            hitter_v,
            lambda: {"date": day, "startsAt": f"{day}T12:00:00Z", "endsAt": f"{day}T13:00:00Z", "recurrence": "once"},
            lambda out: _ok(out),
            {"date": day, "startsAt": f"{day}T12:00:00Z", "endsAt": f"{day}T13:00:00Z", "recurrence": "once", "role": "nope"},
        ),
        ("hitter_messages", hitter_token, hitter_v, dict, lambda out: _ok(out), {"unexpected": True}),
        (
            "hitter_message_draft",
            hitter_token,
            hitter_v,
            lambda: {"threadId": hitter_thread_id, "body": "footwork drill"},
            lambda out: ctx.update(hitter_draft=_ok(out)["draftId"]) or True,
            {"threadId": "thr_doesnotexist00", "body": "hi"},
        ),
        (
            "hitter_message_send",
            hitter_token,
            hitter_v,
            lambda: {"threadId": hitter_thread_id, "body": "footwork drill", "draftId": ctx["hitter_draft"]},
            lambda out: _ok(out)["messageId"],
            lambda: {"threadId": hitter_thread_id, "body": "footwork drill", "draftId": "garbage"},
        ),
        (
            "player_lessons",
            maya_token,
            maya_v,
            lambda: {"scope": "upcoming"},
            lambda out: [b for b in _ok(out) if b["id"] == booking_id] or (_ for _ in ()).throw(AssertionError(f"booking missing: {out}")),
            {"scope": "someday"},
        ),
        (
            "player_open_slots",
            maya_token,
            maya_v,
            lambda: {"slug": slug["slug"], "role": "private", "from": world.in_days(0), "days": 42},
            lambda out: [s for d in _ok(out)["days"] for s in d["slots"]] or (_ for _ in ()).throw(AssertionError("no slots")),
            {"slug": "no-such-coach", "days": 42},
        ),
        (
            "player_book_slot",
            maya_token,
            maya_v,
            lambda: {"slotToken": ctx["slot_token"], "method": "cash"},
            lambda out: _ok(out)["booking"]["id"],
            {"slotToken": "x" * 40},
        ),
        (
            "player_book_session",
            maya_token,
            maya_v,
            lambda: {"sessionId": ctx["session2_open"]},
            lambda out: _ok(out)["booking"]["id"],
            {"sessionId": "ses_doesnotexist00"},
        ),
        (
            "player_coach_threads",
            maya_token,
            maya_v,
            dict,
            lambda out: [t for t in _ok(out) if t["id"] == thread_id] or (_ for _ in ()).throw(AssertionError("thread missing")),
            {"unexpected": True},
        ),
        (
            "player_message_start",
            maya_token,
            maya_v,
            lambda: {"providerId": coach["providerId"]},
            lambda out: _ok(out)["threadId"] == thread_id,
            {"providerId": "prv_doesnotexist00"},
        ),
        (
            "player_message_draft",
            maya_token,
            maya_v,
            lambda: {"threadId": thread_id, "body": "Thanks!"},
            lambda out: ctx.update(draft=_ok(out)["draftToken"]) or True,
            {"threadId": "thr_doesnotexist00", "body": "hi"},
        ),
        (
            "player_message_send",
            maya_token,
            maya_v,
            lambda: {"threadId": thread_id, "body": "Thanks!", "draftToken": ctx["draft"]},
            lambda out: _ok(out)["messageId"],
            {"threadId": thread_id, "body": "Thanks!", "draftToken": "garbage"},
        ),
        ("player_balance", maya_token, maya_v, dict, lambda out: _ok(out) is None or _ok(out), {"unexpected": True}),
        ("player_cancel_booking", maya_token, maya_v, lambda: {"bookingId": booking_id}, lambda out: _ok(out)["summary"], {"bookingId": "bkg_doesnotexist00"}),
        (
            "parent_children",
            pat_token,
            pat_v,
            dict,
            lambda out: [k for k in _ok(out)["children"] if k["displayName"] == "Mia Kid"] or (_ for _ in ()).throw(AssertionError(f"junior missing: {out}")),
            {"unexpected": True},
        ),
        ("parent_child_lessons", pat_token, pat_v, lambda: {"scope": "upcoming"}, lambda out: _ok(out), {"scope": "someday"}),
        (
            "parent_book_for_child",
            pat_token,
            pat_v,
            lambda: {"playerId": ctx["mia"], "sessionId": session_id},
            lambda out: _ok(out)["booking"]["id"],
            {"playerId": "ply_doesnotexist00", "sessionId": session_id},
        ),
        (
            "parent_cancel_for_child",
            pat_token,
            pat_v,
            lambda: {"bookingId": ctx["mia_booking"]},
            lambda out: _ok(out)["summary"],
            {"bookingId": "bkg_doesnotexist00"},
        ),
        ("parent_coach_threads", pat_token, pat_v, dict, lambda out: isinstance(_ok(out), list), {"unexpected": True}),
        (
            "parent_message_start",
            pat_token,
            pat_v,
            lambda: {"providerId": coach["providerId"]},
            lambda out: _ok(out)["threadId"],
            {"providerId": "prv_doesnotexist00"},
        ),
        (
            "parent_message_draft",
            pat_token,
            pat_v,
            lambda: {"threadId": ctx["pat_thread"], "body": "Hello coach"},
            lambda out: ctx.update(pat_draft=_ok(out)["draftToken"]) or True,
            {"threadId": "thr_doesnotexist00", "body": "hi"},
        ),
        (
            "parent_message_send",
            pat_token,
            pat_v,
            lambda: {"threadId": ctx["pat_thread"], "body": "Hello coach", "draftToken": ctx["pat_draft"]},
            lambda out: _ok(out)["messageId"],
            lambda: {"threadId": ctx["pat_thread"], "body": "Hello coach", "draftToken": "garbage"},
        ),
        ("parent_balance", pat_token, pat_v, dict, lambda out: _ok(out) is None or _ok(out), {"unexpected": True}),
    ]

    [mia] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL", [pat["userId"]])
    ctx["mia"] = mia["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mia["id"]])
    deps = _deps()

    async def call(token: str, verified: Any, name: str, args: Any) -> Any:
        return await tool_run.run_tool(deps, verified, token, name, args)

    from app.domains.coaches.service.courts import add_court

    court = await add_court(db.db, coach["providerId"], {"name": "Acorn Park"})
    hitter_court = await add_court(db.db, hitter["providerId"], {"name": "Hitter Park"})
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 60, rate_hitting_cents = 5000, gap_minutes = 0 WHERE id = $1",
        [coach["providerId"]],
    )
    await db.db.query("UPDATE providers SET hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1", [hitter["providerId"]])
    await call(
        coach_token,
        coach_v,
        "coach_availability_set",
        {"hours": [{"weekday": 1, "startTime": "09:00", "endTime": "12:00", "courtId": court["id"]}], "gapMinutes": 0},
    )
    open_slots = await call(maya_token, maya_v, "player_open_slots", {"slug": slug["slug"], "role": "private", "from": world.in_days(0), "days": 42})
    days = _ok(open_slots)["days"]
    ctx["slot_token"] = next(s["slotToken"] for d in days for s in d["slots"])
    created = await call(
        coach_token,
        coach_v,
        "coach_lesson_create",
        {"kind": "group", "title": "Second Group", "capacity": 6, "startDate": world.in_days(10), "startTime": "18:00", "durationMinutes": 60},
    )
    ctx["session2_open"] = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [_ok(created)["offeringId"]]))[0][
        "id"
    ]
    mia_booked = await call(pat_token, pat_v, "parent_book_for_child", {"playerId": ctx["mia"], "sessionId": session_id})
    ctx["mia_booking"] = _ok(mia_booked)["booking"]["id"]
    pat_thread = await call(pat_token, pat_v, "parent_message_start", {"providerId": coach["providerId"]})
    ctx["pat_thread"] = _ok(pat_thread)["threadId"]
    hitter_hours = await call(
        hitter_token,
        hitter_v,
        "hitter_hours_set",
        {"hours": [{"weekday": 3, "startTime": "10:00", "endTime": "14:00", "courtId": hitter_court["id"]}], "gapMinutes": 0},
    )
    _ok(hitter_hours)
    hitter_open = await call(maya_token, maya_v, "player_open_slots", {"slug": hitter_slug["slug"], "role": "hitting", "from": world.in_days(0), "days": 42})
    hitter_days = _ok(hitter_open)["days"]
    hitter_slot = next(s["slotToken"] for d in hitter_days for s in d["slots"])
    hitter_booked = await call(maya_token, maya_v, "player_book_slot", {"slotToken": hitter_slot, "method": "cash"})
    _ok(hitter_booked)["booking"]["id"]
    hitter_thread = await start_thread(db.db, maya, StartThread(provider_id=hitter["providerId"]))
    hitter_thread_id = hitter_thread["threadId"]

    from app.core.errors import AppError

    for name, token, verified, make_ok, check_ok, bad in table:
        ok_outcome = await call(token, verified, name, make_ok())
        assert check_ok(ok_outcome), f"{name} success: {ok_outcome}"
        bad_args = bad() if callable(bad) else bad
        try:
            bad_outcome = await call(token, verified, name, bad_args)
        except AppError as error:
            assert str(error), f"{name} wrong id has no message"
        else:
            message = _plain_error(bad_outcome)
            assert isinstance(message, str) and message, f"{name} wrong id"

    assert {row[0] for row in table} == set(TOOL_KINDS) - {"ping"}
    assert await call(coach_token, coach_v, "ping", {}) == {"ok": "pong"}
    again = _ok(await call(pat_token, pat_v, "parent_coach_threads", {}))
    assert any(t["id"] == ctx["pat_thread"] for t in again), again
    [sent] = await db.db.query('SELECT body, sent_via AS "sentVia" FROM messages WHERE id = $1', [ctx["coach_msg"]])
    assert sent["body"] == "See you at 7!" and (sent["sentVia"] or "").startswith("mcp:"), sent


async def test_connector_tool_registry_matches_table() -> None:
    registry: dict[str, Any] = {}
    register_all_tools(registry)
    assert set(registry) == set(TOOL_KINDS) - {"ping"}
