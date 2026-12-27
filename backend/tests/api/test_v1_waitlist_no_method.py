from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import request_cards as cards_svc
from tests import world
from tests.api.people import on_the_phone, refusal


async def test_waitlist_join_needs_no_method(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("No Method Ned")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    payer = await world.player("Wait Wendy")
    mine = await on_the_phone(payer)
    joined = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "waitlistPlayerIds": [payer["playerId"]]},
    )
    assert joined.status_code == 201, joined.text[:300]
    booking_id = joined.json()["waitlisted"][0]["id"]
    [row] = await db.db.query("SELECT status, pay_method FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["pay_method"]) == ("waitlisted", None)
    from app.core.db import tx
    from app.domains.bookings.service.allocation import promote_waitlist
    from app.domains.schedule.service.sessions import require_session

    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert place["state"] == "offered"
    bare = await api.post(f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": place["version"]})
    assert refusal(bare) == (422, "invalid_input", "method_required")
