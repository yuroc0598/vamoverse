from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import request_versions as versions
from tests import world
from tests.api.people import on_the_phone


async def test_waitlist_join_lines_carry_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Day Dana")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Ted"), session["id"], method="venmo")
    gus = await world.player("Gus Wait")
    joined = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(gus), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "waitlistPlayerIds": [gus["playerId"]]},
    )
    assert joined.status_code == 201, joined.text[:200]
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'", [teacher["providerId"], gus["userId"]]
    )
    rows = await db.db.query("SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind = 'waitlist'", [thread["id"]])
    assert len(rows) == 2
    by_aud = {r["audience"]: r["body"] for r in rows}
    assert by_aud["coach"].startswith("Gus is #1 on the waitlist for Clinic on ")
    assert by_aud["others"].startswith("You’re #1 on the waitlist for Clinic on ")
    assert all(re.search(r"on \w{3}, \w{3} \d+\.$", body) for body in by_aud.values())
    booking_id = joined.json()["waitlisted"][0]["id"]
    left = await api.post(
        f"/v1/bookings/{booking_id}/leave-waitlist",
        headers={**await on_the_phone(gus), "Idempotency-Key": uuid4().hex},
        json={"version": versions.mint_place_version(booking_id, "waitlisted", 1, None, 4000)},
    )
    assert left.status_code == 200, left.text[:200]
    gone = await db.db.query("SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind = 'waitlist_left'", [thread["id"]])
    assert len(gone) == 2
    assert all(re.search(r"on \w{3}, \w{3} \d+\.$", r["body"]) for r in gone)
