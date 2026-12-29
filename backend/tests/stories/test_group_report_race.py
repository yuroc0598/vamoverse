import asyncio

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", repeatWeekdays=[3], endDate=world.in_days(30))
    session_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]]))[0]["id"]
    await world.booked(maya, session_id)
    await world.booked(sam, session_id)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert started.status_code in (200, 201), started.text[:200]
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert listed.status_code == 200, listed.text[:200]
    return {"maya": maya, "sam": sam, "thread_id": started.json()["threadId"]}


async def _report(api: httpx.AsyncClient, viewer: dict, thread_id: str, reason: str) -> httpx.Response:
    return await api.post(f"/v1/threads/{thread_id}/group-report", headers=await on_the_phone(viewer), json={"reason": reason})


async def test_simultaneous_reports_save_one_row(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    for _ in range(5):
        await db.db.query("DELETE FROM message_reports")
        first, second = await asyncio.gather(_report(api, w["maya"], w["thread_id"], "spam"), _report(api, w["maya"], w["thread_id"], "harassment"))
        assert first.status_code == 204 and second.status_code == 204
        rows = await db.db.query("SELECT reason FROM message_reports WHERE target_type = 'group_conversation'")
        assert len(rows) == 1


async def test_many_racers_one_row_per_reporter(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    many = await asyncio.gather(*[_report(api, w["maya"], w["thread_id"], "other") for _ in range(8)])
    assert all(r.status_code == 204 for r in many)
    assert await db.db.query("SELECT 1 FROM message_reports WHERE target_type = 'group_conversation'") != []
    assert len(await db.db.query("SELECT id FROM message_reports WHERE target_type = 'group_conversation'")) == 1
    two = await asyncio.gather(
        _report(api, w["sam"], w["thread_id"], "spam"),
        _report(api, w["sam"], w["thread_id"], "spam"),
        _report(api, w["maya"], w["thread_id"], "spam"),
    )
    assert all(r.status_code == 204 for r in two)
    assert len(await db.db.query("SELECT id FROM message_reports WHERE target_type = 'group_conversation'")) == 2


async def test_simultaneous_reports_keep_one_reason(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    reasons: set[str] = set()
    for _ in range(5):
        await db.db.query("DELETE FROM message_reports")
        first, second = await asyncio.gather(_report(api, w["maya"], w["thread_id"], "spam"), _report(api, w["maya"], w["thread_id"], "harassment"))
        assert first.status_code == 204 and second.status_code == 204
        [row] = await db.db.query("SELECT reason FROM message_reports WHERE target_type = 'group_conversation'")
        reasons.add(row["reason"])
    assert reasons <= {"spam", "harassment"}
