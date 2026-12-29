import asyncio
import time
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed
from tests.two_at_once import Held


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    await world.booked(maya, session_id)
    await world.booked(sam, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "maya": maya, "sam": sam, "session_id": session_id, "thread_id": opened.json()["threadId"]}


async def _move(api: httpx.AsyncClient, coach: dict, session_id: str, body: dict) -> httpx.Response:
    return await api.post(f"/v1/coach/sessions/{session_id}/move", headers=await on_the_phone(coach), json=body)


async def _seen(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["messages"]


async def test_move_posts_one_line_per_booker(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    rows = await db.db.query(
        "SELECT audience, recipient_user_id AS recipient, body, update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'",
        [w["thread_id"]],
    )
    want = sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])
    assert sorted((r["audience"], r["recipient"]) for r in rows) == want
    assert {r["kind"] for r in rows} == {"lesson_moved"}
    maya_sees = await _seen(api, w["maya"], w["thread_id"])
    assert len(maya_sees) == 1
    assert maya_sees[0]["update"]["kind"] == "lesson_moved"
    assert maya_sees[0]["update"]["action"]["label"] == "View class"
    assert "6 to 7:30 PM" in maya_sees[0]["body"]
    coach_sees = await _seen(api, w["coach"], w["thread_id"])
    assert "You moved" in coach_sees[0]["body"] and coach_sees[0]["mine"] is False


async def test_replay_and_unmoved_edits_post_nothing(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "18:00"})).status_code == 200
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    bodies = [m["body"] for m in await _seen(api, w["maya"], w["thread_id"])]
    assert bodies == [b for b in bodies if "moved" in b] and len(bodies) == 3
    keys = await db.db.query(
        "SELECT event_key AS k FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'coach' ORDER BY created_at",
        [w["thread_id"]],
    )
    assert [r["k"] for r in keys] == [f"lesson_moved:{w['session_id']}:m{n}" for n in (1, 2, 3)]


async def test_move_skips_closed_bookings_and_strangers(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND booked_by_user_id = $2", [w["session_id"], w["sam"]["userId"]])
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    assert len(await _seen(api, w["maya"], w["thread_id"])) == 1
    assert refusal(await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["sam"])))[0] == 404
    rows = await db.db.query("SELECT recipient_user_id AS recipient FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    assert sorted(r["recipient"] or "" for r in rows) == sorted(["", w["maya"]["userId"]])


async def test_cancel_posts_one_line_without_the_reason(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    done = await api.post(
        f"/v1/coach/sessions/{w['session_id']}/cancel",
        headers=await on_the_phone(w["coach"]),
        json={"reason": "Rain all afternoon, courts flooded"},
    )
    assert done.status_code == 200, done.text[:200]
    rows = await db.db.query(
        "SELECT audience, recipient_user_id AS recipient, body, update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'",
        [w["thread_id"]],
    )
    want = sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])
    assert sorted((r["audience"], r["recipient"]) for r in rows) == want
    assert {r["kind"] for r in rows} == {"lesson_cancelled"}
    assert all("Rain" not in r["body"] for r in rows)
    maya_sees = await _seen(api, w["maya"], w["thread_id"])
    assert len(maya_sees) == 1
    assert "cancelled" in maya_sees[0]["body"] and maya_sees[0]["update"]["kind"] == "lesson_cancelled"


async def test_previews_write_no_lines(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    preview = await api.post(f"/v1/coach/sessions/{w['session_id']}/move-preview", headers=await on_the_phone(w["coach"]), json={"startTime": "19:30"})
    assert preview.status_code == 200, preview.text[:200]
    assert await db.db.query("SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]]) == []


async def test_move_reaches_only_confirmed_bookers(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    conf = await world.player("Confirmed Pat")
    inv = await world.player("Invited Izzy")
    wait = await world.player("Waitlisted Walt")
    gone = await world.player("Cancelled Cal")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    await world.booked(conf, session_id)
    await world.booked(inv, session_id)
    await world.booked(wait, session_id)
    cancelled = await world.booked(gone, session_id)
    await db.db.query(
        "UPDATE bookings SET status = 'invited' WHERE id = $1",
        [(await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session_id, inv["userId"]]))[0]["id"]],
    )
    await db.db.query(
        "UPDATE bookings SET status = 'waitlisted' WHERE id = $1",
        [(await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session_id, wait["userId"]]))[0]["id"]],
    )
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [cancelled["booking"]["id"]])
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    thread_id = opened.json()["threadId"]
    assert (await _move(api, coach, session_id, {"startTime": "19:30"})).status_code == 200
    rows = await db.db.query("SELECT recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'others'", [thread_id])
    assert [r["r"] for r in rows] == [conf["userId"]]


async def test_all_previews_write_no_lines(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (
        await api.post(f"/v1/coach/sessions/{w['session_id']}/move-preview", headers=await on_the_phone(w["coach"]), json={"startTime": "19:30"})
    ).status_code == 200
    assert (
        await api.post(f"/v1/coach/sessions/{w['session_id']}/update-preview", headers=await on_the_phone(w["coach"]), json={"startTime": "19:30"})
    ).status_code == 200
    [tz] = await db.db.query("SELECT timezone AS z FROM providers WHERE id = $1", [w["coach"]["providerId"]])
    [day] = await db.db.query("SELECT (starts_at AT TIME ZONE $2)::date AS d FROM sessions WHERE id = $1", [w["session_id"], tz["z"]])
    preview = await api.get(f"/v1/coach/days/{day['d']}/cancel-preview", headers=await on_the_phone(w["coach"]))
    assert preview.status_code == 200, preview.text[:200]
    [count] = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    assert count["n"] == 0


async def test_announce_join_leave_post_no_update_lines(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (
        await api.post(f"/v1/threads/{w['thread_id']}/announcements", headers=await on_the_phone(w["coach"]), json={"body": "Bring water."})
    ).status_code in (200, 201)
    assert (await api.post(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["maya"]), json={"body": "See you."})).status_code == 201
    [count] = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    assert count["n"] == 0


async def test_concurrent_moves_serialize_one_line_per_recipient(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    done = await asyncio.gather(*[_move(api, w["coach"], w["session_id"], {"startTime": "19:30"}) for _ in range(3)])
    assert all(r.status_code == 200 for r in done)
    rows = await db.db.query(
        "SELECT audience, recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved'",
        [w["thread_id"]],
    )
    assert sorted((r["audience"], r["r"]) for r in rows) == sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])


async def test_move_and_cancel_with_cold_readers(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    await db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1", [w["thread_id"]])
    await db.db.query("UPDATE conversation_members SET alias = NULL, alias_noun = NULL")
    outs = await asyncio.gather(
        _move(api, w["coach"], w["session_id"], {"startTime": "19:30"}),
        *[api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["maya"])) for _ in range(4)],
        *[api.get(f"/v1/threads/{w['thread_id']}/members", headers=await on_the_phone(w["coach"])) for _ in range(4)],
    )
    assert all(r.status_code == 200 for r in outs)
    rows = await db.db.query(
        "SELECT audience, recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved'",
        [w["thread_id"]],
    )
    assert sorted((r["audience"], r["r"]) for r in rows) == sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])


async def test_move_proceeds_while_alias_lock_held(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    blocker = Held()
    try:
        await (await blocker.__aenter__()).query("SELECT pg_advisory_xact_lock($1::int, hashtext($2))", [1196310860, w["thread_id"]])
        started = time.monotonic()
        pending = asyncio.create_task(_move(api, w["coach"], w["session_id"], {"startTime": "19:30"}))
        done = await asyncio.wait_for(asyncio.shield(pending), timeout=10.0)
        assert (time.monotonic() - started) * 1000 < 9000
        assert done.status_code == 200, done.text[:200]
    finally:
        await blocker.abort()
    rows = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    assert rows[0]["n"] == 3


async def test_move_with_unset_aliases_posts_lines(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query("UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1", [w["thread_id"]])
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    rows = await db.db.query("SELECT audience, recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    assert sorted((r["audience"], r["r"]) for r in rows) == sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])


async def test_block_racing_move_keeps_lines_correct(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    outs = await asyncio.gather(
        _move(api, w["coach"], w["session_id"], {"startTime": "19:30"}),
        db.db.query(
            "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            [w["coach"]["providerId"], w["maya"]["userId"]],
        ),
    )
    assert outs[0].status_code == 200
    rows = await db.db.query("SELECT audience, recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update'", [w["thread_id"]])
    by = sorted((r["audience"], r["r"]) for r in rows)
    full = sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])
    assert by == full or by == sorted([("coach", None), ("others", w["sam"]["userId"])])
    assert len({r["r"] for r in rows if r["r"]}) == len([r for r in rows if r["r"]])


async def test_move_with_no_bookers_posts_nothing(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    thread_id = opened.json()["threadId"]
    assert (await _move(api, coach, session_id, {"startTime": "19:30"})).status_code == 200
    [count] = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [thread_id])
    assert count["n"] == 0


async def test_provider_booker_blocked_gets_no_line(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    hitting = await world.hitter("Holly Hitter")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [hitting["userId"]])
    booked = await world.booked(hitting, w["session_id"])
    assert booked["booking"]["status"] == "confirmed"
    await db.db.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [hitting["userId"], w["coach"]["userId"]]
    )
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    rows = await db.db.query(
        "SELECT recipient_user_id AS r FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'others'", [w["thread_id"]]
    )
    assert sorted(r["r"] for r in rows) == sorted([w["maya"]["userId"], w["sam"]["userId"]])


async def test_block_after_post_hides_line_from_reads(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    assert len(await _seen(api, w["maya"], w["thread_id"])) == 1
    await db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["coach"]["providerId"], w["maya"]["userId"]]
    )
    seen = await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["maya"]))
    assert seen.status_code == 200, seen.text[:200]
    assert all(m.get("update", {}).get("kind") != "lesson_moved" for m in seen.json()["messages"])
    listed = await api.get("/v1/threads", headers=await on_the_phone(w["maya"]))
    assert any(t["id"] == w["thread_id"] for t in listed.json()["items"])
    assert any(m.get("update", {}).get("kind") == "lesson_moved" for m in await _seen(api, w["coach"], w["thread_id"]))


async def test_cancelled_and_court_lines_carry_view_class(api: httpx.AsyncClient) -> None:

    teacher, thead = await people.coach()
    court = await api.post("/v1/coach/courts", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"name": "Berry Field"}, timeout=120.0)
    assert court.status_code in (200, 201), court.text[:300]
    made = await world.lesson(
        teacher, kind="group", title="Clinic", capacity=6, priceCents=3000, methods=["cash"], startDate=world.in_days(2), startTime="18:00"
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, session["id"], method="cash")
    thread_id = (await api.post("/v1/threads", headers=await on_the_phone(teacher), json={"sessionId": session["id"]})).json()["threadId"]
    changed = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers=thead, json={"courtId": court.json()["id"]}, timeout=120.0)
    assert changed.status_code == 200, changed.text[:200]
    cancelled = await api.post(
        f"/v1/coach/sessions/{session['id']}/cancel", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}, timeout=120.0
    )
    assert cancelled.status_code == 200, cancelled.text[:200]
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    by_kind = {m["update"]["kind"]: m["update"] for m in seen.json()["messages"] if m.get("update")}
    assert by_kind["court_changed"]["action"]["label"] == "View class"
    assert by_kind["lesson_cancelled"]["action"]["label"] == "View class"


async def test_day_cancel_posts_same_lines_as_session_cancel(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    [tz] = await db.db.query("SELECT timezone AS z FROM providers WHERE id = $1", [w["coach"]["providerId"]])
    [day] = await db.db.query("SELECT (starts_at AT TIME ZONE $2)::date AS d FROM sessions WHERE id = $1", [w["session_id"], tz["z"]])
    preview = await api.get(f"/v1/coach/days/{day['d']}/cancel-lessons-preview", headers=await on_the_phone(w["coach"]))
    assert preview.status_code == 200, preview.text[:200]
    done = await api.post(
        f"/v1/coach/days/{day['d']}/cancel-lessons",
        headers={**(await on_the_phone(w["coach"])), "Idempotency-Key": uuid4().hex},
        json={"version": preview.json()["version"], "reasonKey": "weather"},
    )
    assert done.status_code == 200, done.text[:200]
    rows = await db.db.query(
        "SELECT audience, recipient_user_id AS recipient, update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'",
        [w["thread_id"]],
    )
    want = sorted([("coach", None), ("others", w["maya"]["userId"]), ("others", w["sam"]["userId"])])
    assert sorted((r["audience"], r["recipient"]) for r in rows) == want
    assert {r["kind"] for r in rows} == {"lesson_cancelled"}


async def test_quiet_series_stop_posts_no_cancel_lines(api: httpx.AsyncClient) -> None:

    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    start = world.in_days(2)
    offering = await world.lesson(
        coach,
        kind="group",
        title="Clinic",
        capacity=10,
        audience="all",
        startDate=start,
        startTime="18:00",
        repeatWeekdays=[world.api_weekday(start)],
        endDate=world.in_days(30),
    )
    ids = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])]
    assert len(ids) >= 2
    maya = await world.player("Maya Chen")
    await world.booked(maya, ids[0])
    thread_id = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"sessionId": ids[0]})).json()["threadId"]
    stopped = await api.post(
        f"/v1/coach/offerings/{offering['offering']['id']}/stop",
        headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"cancelBooked": True},
    )
    assert stopped.status_code == 200, stopped.text[:200]
    [booking] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1", [ids[0]])
    assert booking["status"] == "cancelled"
    [count] = await db.db.query(
        "SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_cancelled'", [thread_id]
    )
    assert count["n"] == 0


async def test_targeted_line_read_gate_matrix(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    assert len(await _seen(api, w["maya"], w["thread_id"])) == 1
    [sam_booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [w["session_id"], w["sam"]["userId"]])
    assert (await api.post(f"/v1/bookings/{sam_booking['id']}/cancel", headers=keyed(await on_the_phone(w["sam"])), json={})).status_code == 200
    assert refusal(await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["sam"])))[0] == 404
    await db.db.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w["maya"]["userId"], w["coach"]["userId"]]
    )
    hidden = await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(w["maya"]))
    assert hidden.status_code == 200, hidden.text[:200]
    assert all(m.get("update", {}).get("kind") != "lesson_moved" for m in hidden.json()["messages"])
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [w["maya"]["userId"], w["coach"]["userId"]])
    assert len(await _seen(api, w["maya"], w["thread_id"])) == 1


async def test_targeted_line_unread_and_late_joiner(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await _move(api, w["coach"], w["session_id"], {"startTime": "19:30"})).status_code == 200
    listed = await api.get("/v1/threads", headers=await on_the_phone(w["maya"]))
    row = next(t for t in listed.json()["items"] if t["id"] == w["thread_id"])
    assert row["unread"] >= 1
    late = await world.player("Late Lou")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [late["userId"]])
    await world.booked(late, w["session_id"])
    seen = await api.get(f"/v1/threads/{w['thread_id']}/messages", headers=await on_the_phone(late))
    assert seen.status_code == 200, seen.text[:200]
    assert all(m.get("update", {}).get("kind") != "lesson_moved" for m in seen.json()["messages"])
