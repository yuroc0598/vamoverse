from uuid import uuid4

import httpx

from app.core import db
from app.core.ids import new_id
from tests import world
from tests.api.people import on_the_phone


async def test_session_bookings_carry_pending_payment(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], startTime="18:00", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    mine = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    seen = await api.get(f"/v1/sessions/{session['id']}", headers=mine)
    assert seen.status_code == 200
    assert [(b["id"], b["pendingPayment"]) for b in seen.json()["bookings"]] == [(booking_id, False)]
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 4000, 'checkout', 'pending', 'dev', $5)",
        [new_id("pay"), teacher["providerId"], parent["userId"], booking_id, uuid4().hex],
    )
    again = await api.get(f"/v1/sessions/{session['id']}", headers=mine)
    assert [(b["id"], b["pendingPayment"]) for b in again.json()["bookings"]] == [(booking_id, True)]
