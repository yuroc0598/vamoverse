import asyncio

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def _group() -> tuple[dict, str]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    return teacher, session["id"], offering["offering"]["id"]


async def _pref(api: httpx.AsyncClient, headers: dict, show: bool) -> None:
    seen = await api.patch("/v1/me/account", headers=headers, json={"showNameInNewGroups": show})
    assert seen.status_code == 200, seen.text[:200]


async def _book(api: httpx.AsyncClient, headers: dict, session_id: str, player_ids: list | None = None) -> dict:
    body: dict = {"sessionId": session_id}
    if player_ids is not None:
        body["playerIds"] = player_ids
    made = await api.post("/v1/bookings", headers=headers, json=body)
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]


async def _decision(user_id: str, source_id: str) -> bool | None:
    rows = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1 AND source_id = $2", [user_id, source_id])
    return rows[0]["show"] if rows else None


async def test_decision_reads_the_setting_at_confirm_and_keeps_it(api: httpx.AsyncClient) -> None:
    _, session_id, offering_id = await _group()
    on = await world.player("Maya Chen")
    off = await world.player("Sam Okafor")
    on_phone = await on_the_phone(on)
    off_phone = await on_the_phone(off)
    await _pref(api, on_phone, True)
    await _book(api, on_phone, session_id)
    await _book(api, off_phone, session_id)
    assert await _decision(on["userId"], offering_id) is True
    assert await _decision(off["userId"], offering_id) is False
    await _pref(api, on_phone, False)
    await _pref(api, off_phone, True)
    assert await _decision(on["userId"], offering_id) is True
    assert await _decision(off["userId"], offering_id) is False


async def test_repeat_booking_in_the_same_offering_decides_nothing_new(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [offering["offering"]["id"]])
    assert len(sessions) == 2
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    await _book(api, phone, sessions[0]["id"])
    assert await _decision(me["userId"], offering["offering"]["id"]) is False
    await _pref(api, phone, True)
    await _book(api, phone, sessions[1]["id"])
    assert await _decision(me["userId"], offering["offering"]["id"]) is False


async def test_kid_and_unconfirmed_adult_bookings_decide_off(api: httpx.AsyncClient) -> None:
    _, session_id, offering_id = await _group()
    parent = await world.player("Dana Cruz")
    kid = await world.junior(parent, "Leo Cruz", 2014)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    outsider = await world.player("Rae Outsider")
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [outsider["userId"]])
    parent_phone = await on_the_phone(parent)
    await _pref(api, parent_phone, True)
    await _book(api, parent_phone, session_id, [kid["id"]])
    assert await _decision(parent["userId"], offering_id) is False
    await _book(api, await on_the_phone(outsider), session_id)
    assert await _decision(outsider["userId"], offering_id) is False


async def test_cancelled_first_booking_blocks_a_later_decision(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [offering["offering"]["id"]])
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    await _pref(api, phone, True)
    first = await _book(api, phone, sessions[0]["id"])
    cancelled = await api.post(f"/v1/bookings/{first['id']}/cancel", headers=phone, json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    await _db.db.query("DELETE FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    await _book(api, phone, sessions[1]["id"])
    assert await _db.db.query("SELECT 1 FROM chat_first_join WHERE user_id = $1", [me["userId"]]) == []


async def test_coach_blocked_account_gets_no_decision(api: httpx.AsyncClient) -> None:
    teacher, session_id, _ = await _group()
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    await _pref(api, phone, True)
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], me["userId"]])
    denied = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id})
    assert denied.status_code in (403, 404), denied.text[:200]
    assert await _db.db.query("SELECT 1 FROM chat_first_join WHERE user_id = $1", [me["userId"]]) == []


async def test_concurrent_confirms_of_one_offering_leave_one_decision(api: httpx.AsyncClient) -> None:

    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, kind="group", capacity=8, priceCents=5000, methods=["cash"], audience="all")
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 3", [offering["offering"]["id"]])
    me = await world.player("Maya Chen")
    phone = await on_the_phone(me)
    await _pref(api, phone, True)
    results = await asyncio.gather(*[api.post("/v1/bookings", headers=phone, json={"sessionId": s["id"]}) for s in sessions])
    assert all(row.status_code == 201 for row in results), [row.text[:100] for row in results]
    joins = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [me["userId"]])
    assert len(joins) == 1
    assert joins[0]["show"] is True


async def test_two_sides_booking_at_once_leave_one_membership_each(api: httpx.AsyncClient) -> None:

    _, session_id, _ = await _group()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    maya_phone = await on_the_phone(maya)
    sam_phone = await on_the_phone(sam)
    first, second = await asyncio.gather(
        api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id}),
        api.post("/v1/bookings", headers=sam_phone, json={"sessionId": session_id}),
    )
    assert first.status_code == 201, first.text[:200]
    assert second.status_code == 201, second.text[:200]
    [thread] = [t for t in (await api.get("/v1/threads", headers=sam_phone)).json()["items"] if t["kind"] == "offering"]
    for person in (maya, sam):
        bookings = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, person["playerId"]])
        assert bookings == [{"n": 1}]
        members = await _db.db.query(
            "SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL",
            [thread["id"], person["userId"]],
        )
        assert members == [{"n": 1}]
