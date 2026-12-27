from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_add_anyway_invites_over_busy_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    clinic = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["venmo"])
    [busy] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [clinic["offering"]["id"]])
    await world.booked(await world.player("Seat Ted"), busy["id"], method="venmo")
    maya = await world.player("Maya Overlap")
    await db.db.query("UPDATE players SET ntrp = 3.5 WHERE user_id = $1", [maya["userId"]])
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [feeder_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(maya, feeder_row["id"], method="venmo")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    coach = await on_the_phone(teacher)
    day = world.in_days(2)
    body = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["venmo"],
        "startDate": day,
        "startTime": "18:00",
        "durationMinutes": 60,
        "forPlayerId": me["id"],
    }
    first = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=body)
    assert first.status_code == 409, first.text[:200]
    made = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json={**body, "allowOverlap": True})
    assert made.status_code == 201, made.text[:300]
    invite_id = made.json()["booking"]["id"]
    done = await api.post(
        f"/v1/bookings/{invite_id}/accept-invite", headers={**await on_the_phone(maya), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert done.status_code == 200, done.text[:300]
    rows = await db.db.query("SELECT status FROM bookings WHERE id = $1", [invite_id])
    assert rows[0]["status"] == "confirmed"
    [ted] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [busy["id"]])
    assert ted["status"] == "confirmed"
