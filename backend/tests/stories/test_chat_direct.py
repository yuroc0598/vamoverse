from uuid import uuid4

import httpx

from app.core import db, settings
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _booked_session(teacher: dict) -> str:
    await world.lesson(teacher)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [teacher["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    return session["id"]


async def test_direct_thread_opens_before_booking_and_stays_after(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    phone = await on_the_phone(player)
    opened_first = await api.post("/v1/threads", headers=_once(phone), json={"providerId": coach["providerId"]})
    assert opened_first.status_code == 201, opened_first.text[:200]
    session_id = await _booked_session(coach)
    booked = await api.post("/v1/bookings", headers=_once(phone), json={"sessionId": session_id})
    assert booked.status_code == 201, booked.text[:200]
    opened = await api.post("/v1/threads", headers=_once(phone), json={"providerId": coach["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    assert opened_first.json()["threadId"] == thread_id
    listed = (await api.get("/v1/threads", headers=phone)).json()["items"]
    assert [t["id"] for t in listed if t["kind"] == "direct"] == [thread_id]
    said = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(phone), json={"body": "Hi"})
    assert said.status_code == 201, said.text[:200]
    assert [t["id"] for t in (await api.get("/v1/threads", headers=phone)).json()["items"] if t["kind"] == "direct"] == [thread_id]
    coach_phone = await on_the_phone(coach)
    coach_directs = [t for t in (await api.get("/v1/threads", headers=coach_phone)).json()["items"] if t["kind"] == "direct"]
    assert [(t["id"], t["title"]) for t in coach_directs] == [(thread_id, player["displayName"])]
    assert all("question" not in t for t in coach_directs)


async def test_report_without_block_then_block_and_unblock(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    player_phone = await on_the_phone(player)
    [row] = await db.db.query("SELECT invite_code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_once(player_phone), json={"code": row["invite_code"]})
    assert joined.is_success, joined.text[:200]
    opened = await api.post("/v1/threads", headers=_once(player_phone), json={"providerId": coach["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    said = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(player_phone), json={"body": "buy now"})
    assert said.status_code == 201, said.text[:200]
    coach_phone = await on_the_phone(coach)
    settings.override({**settings.environment(), "VAMO_REPORT_V3": "0"})
    try:
        reported = await api.post(f"/v1/threads/{thread_id}/report", headers=_once(coach_phone), json={"reason": "Selling things"})
        assert reported.status_code == 204, reported.text[:200]
        [report] = await db.db.query("SELECT reason FROM message_reports")
        assert report["reason"] == "Selling things"
        assert await db.db.query("SELECT 1 FROM provider_blocks") == []
        assert await db.db.query("SELECT 1 FROM user_blocks") == []
    finally:
        settings.override(None)
    again = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(player_phone), json={"body": "still here"})
    assert again.status_code == 201, again.text[:200]
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=coach_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    fresh = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(player_phone), json={"body": "hello?"})
    assert fresh.status_code == 403, fresh.text[:200]
    assert "Alex" in fresh.json()["error"]["message"] or "message" in fresh.json()["error"]["message"].lower()
    unblocked = await api.delete(f"/v1/threads/{thread_id}/block", headers=coach_phone)
    assert unblocked.status_code == 204, unblocked.text[:200]
    sorry = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(player_phone), json={"body": "sorry"})
    assert sorry.status_code == 201, sorry.text[:200]
