from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from tests import world


async def test_busy_time_asks_once_then_adds(database: db.Db) -> None:
    teacher = await world.coach("Busy Bea")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_oc', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    first = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [first["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    with pytest.raises(AppError) as clash:
        await world.lesson(teacher, capacity=8, priceCents=4000, methods=["venmo"], allowOverlap=False)
    assert clash.value.details.get("reason") == "clash"
    assert clash.value.message == "Clinic, 6–7 PM, is at the same time."
    second = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["venmo"], allowOverlap=True)
    assert second["offering"]["id"] is not None
