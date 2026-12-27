from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages as packages_svc
from app.domains.packages.service.sell import buy_package
from app.domains.schedule.service.sessions import require_session
from tests import world
from tests.api.people import on_the_phone


async def test_offered_place_carries_prepaid_left(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Pack Pete")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified', private_minutes = 60, rate_private_cents = 4000 WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["venmo"], audience="all", acceptsCredits=True, allowOverlap=True)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player("Pack Pam")
    pack = await packages_svc.add_package(
        db.db,
        teacher["providerId"],
        NewPackage.model_validate({"name": "Private pack", "credits": 3, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60}),
    )
    purchase = await buy_package(db.db, payer["userId"], payer["displayName"], pack["id"], "cash", None)
    await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase["purchase"]["id"]])
    await world.booked(await world.player("Seat Ted"), session["id"], method="venmo")
    mine = await on_the_phone(payer)
    joined = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "waitlistPlayerIds": [payer["playerId"]]}
    )
    assert joined.status_code == 201, joined.text[:200]
    booking_id = joined.json()["waitlisted"][0]["id"]
    waiting = await api.get(f"/v1/bookings/{booking_id}/wait-place", headers=mine)
    assert waiting.json()["prepaidLeft"] == 0
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
    async with tx() as t:
        await promote_waitlist(t, await require_session(t, session["id"]))
    offered = await api.get(f"/v1/bookings/{booking_id}/wait-place", headers=mine)
    assert offered.status_code == 200, offered.text[:200]
    assert (offered.json()["state"], offered.json()["prepaidLeft"]) == ("offered", 3)
