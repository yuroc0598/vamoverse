from __future__ import annotations

from app.core import db, settings
from scripts.seed.people import actor_by_phone
from scripts.seed.shared import CLEAR_JUNIOR_TIER, FIRST_COURT, call, checkout_id, local_slot, simulate_checkout

PAYMENT_FIXTURE_TITLE = "Private lesson · Card at booking"
OFFERING_EXISTS = "SELECT 1 FROM offerings WHERE provider_id = $1 AND title = $2"


async def seed_paid_lesson_fixture() -> bool:
    if settings.payments_mode() != "dev":
        raise RuntimeError("seed data is for local development only")
    alex = await actor_by_phone("+14155550101")
    dave = await actor_by_phone("+14155550105")
    if await db.db.query(OFFERING_EXISTS, [alex["providerId"], PAYMENT_FIXTURE_TITLE]):
        return False
    noah = next((p for p in (await call(dave, "listPlayers", {}))["items"] if p["displayName"] == "Noah Kim"), None)
    if not noah:
        raise RuntimeError("Run the seed first.")
    [court] = await db.db.query(FIRST_COURT, [alex["providerId"]])
    soon = await local_slot(alex["providerId"], 20, 60, 16, 22)
    lesson = await call(
        alex,
        "createOffering",
        {
            "holidays": "keep",
            "kind": "private",
            "title": PAYMENT_FIXTURE_TITLE,
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card", "venmo"],
            "cardTiming": "at_booking",
            "audience": "all",
            "courtId": court["id"],
            "startDate": soon["date"],
            "startTime": soon["time"],
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    await call(dave, "updatePlayer", {"playerId": noah["id"], "tier": "green_ball"})
    booked = await call(dave, "createBooking", {"sessionId": lesson["sessionId"], "playerIds": [noah["id"]], "method": "card"})
    payment = checkout_id(booked.get("checkoutUrl"))
    if payment:
        await simulate_checkout(payment)
    await db.db.query(CLEAR_JUNIOR_TIER, [noah["id"]])
    return True
