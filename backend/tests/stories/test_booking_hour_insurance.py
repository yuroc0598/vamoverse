from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people
from tests.stories.conftest import business_at


async def _pair(api: httpx.AsyncClient) -> tuple[dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    asked = await api.post("/v1/connection-requests", headers=await on_the_phone(maya), json={"userId": teacher["userId"]})
    assert asked.status_code in (200, 201), asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=coach, json={})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    return teacher, coach, maya


async def _december_july(api: httpx.AsyncClient, teacher: dict, coach: dict, maya: dict, now: str, start_date: str, expect_iso: str) -> list[dict]:
    business_at(now)
    mine = await on_the_phone(maya)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        audience="adults",
        startDate=start_date,
        startTime="18:00",
    )
    [session] = await _db.db.query("SELECT id, starts_at AS s FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    assert session["s"].isoformat() == expect_iso
    start = await api.post("/v1/threads", headers=mine, json={"providerId": teacher["providerId"]})
    assert start.status_code in (200, 201), start.text[:200]
    thread_id = start.json()["threadId"]
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    await _db.db.query("UPDATE messages SET created_at = $2 WHERE subject_id = $1", [made.json()["booking"]["id"], now])
    bodies = await _db.db.query(
        "SELECT audience, body FROM messages WHERE update_kind = 'booking_confirmed' AND subject_id = $1 ORDER BY audience", [made.json()["booking"]["id"]]
    )
    assert len(bodies) == 2
    for body in bodies:
        assert "at 6 PM" in body["body"]
        assert "at 5 PM" not in body["body"]
    seen = await api.get(f"/v1/threads/{thread_id}/events", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["todayCount"] >= 1
    assert set(seen.json()["labels"]) == {"lesson booked"}
    for row in seen.json()["recap"]:
        assert "6 PM" in row["detail"]
    assert coach
    return bodies


async def test_december_booking_prints_6pm(api: httpx.AsyncClient) -> None:
    teacher, coach, maya = await _pair(api)
    bodies = await _december_july(api, teacher, coach, maya, "2026-12-01T00:25:00.000Z", "2026-12-07", "2026-12-08T02:00:00+00:00")
    assert "You booked a private lesson with Alex for Mon, Dec 7 at 6 PM." in next(b["body"] for b in bodies if b["audience"] == "others")


async def test_july_booking_prints_6pm(api: httpx.AsyncClient) -> None:
    teacher, coach, maya = await _pair(api)
    bodies = await _december_july(api, teacher, coach, maya, "2027-07-01T00:25:00.000Z", "2027-07-07", "2027-07-08T01:00:00+00:00")
    assert "You booked a private lesson with Alex for Wed, Jul 7 at 6 PM." in next(b["body"] for b in bodies if b["audience"] == "others")
