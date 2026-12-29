from datetime import timedelta

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _at(days: int) -> str:
    return (world.now_utc() + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


async def test_offering_start_follows_the_business_clock(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="group", title="3.5 Doubles Clinic", capacity=4, startDate=world.in_days(10), startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    await world.booked(maya, session_id)
    await db.db.query("UPDATE bookings SET status = 'invited' WHERE session_id = $1", [session_id])
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(5))
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"offeringId": offering["offering"]["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(30))
    assert refusal(await api.post("/v1/threads", headers=await on_the_phone(maya), json={"offeringId": offering["offering"]["id"]}))[0] == 404
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE session_id = $1", [session_id])
    again = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"offeringId": offering["offering"]["id"]})
    assert again.json()["threadId"] == opened.json()["threadId"]


async def test_details_and_list_follow_the_guarded_clock(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startDate=world.in_days(2), startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    await world.booked(maya, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    thread_id = opened.json()["threadId"]
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(10))
    seen = await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(coach))
    assert seen.json()["can"] == {"edit": False, "announce": False, "pin": False}
    assert seen.json()["ended"] is True
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert next(t for t in listed.json()["items"] if t["id"] == thread_id)["past"] is True
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(1))
    seen = await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(coach))
    assert seen.json()["can"] == {"edit": True, "announce": True, "pin": True}
    assert seen.json()["ended"] is False
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert next(t for t in listed.json()["items"] if t["id"] == thread_id)["past"] is False
    assert (await api.post(f"/v1/threads/{thread_id}/hide", headers=await on_the_phone(coach), json={})).status_code == 204
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert all(t["id"] != thread_id for t in listed.json()["items"])
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(10))
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert all(t["id"] != thread_id for t in listed.json()["items"])
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach), json={"body": "See you soon"})).status_code == 201
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert any(t["id"] == thread_id for t in listed.json()["items"])


async def test_read_view_past_follows_the_guarded_clock(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", startDate=world.in_days(2), startTime="18:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])]
    await world.booked(maya, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    thread_id = opened.json()["threadId"]
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(10))
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["past"] is True
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", _at(1))
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["past"] is False
