from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.bookings.service.owed import get_owed
from app.domains.bookings.service.sent import mark_booking_sent
from tests import world


async def _due_booking(database: db.Db) -> str:
    teacher = await world.coach()
    await database.query("UPDATE providers SET venmo_handle = 'coach-seen' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    group = await world.lesson(teacher, priceCents=5000, methods=["venmo"], audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await world.booked(person, session["id"], method="venmo")
    return made["booking"]["id"]


async def test_seen_amount_matching_marks_sent(database: db.Db) -> None:
    booking_id = await _due_booking(database)
    owed = await get_owed(database, booking_id)
    assert owed is not None
    await mark_booking_sent(database, booking_id, "venmo", owed["amountCents"])
    again = await get_owed(database, booking_id)
    assert again is not None
    assert again["sentAt"] is not None


async def test_seen_amount_changed_conflicts_with_current(database: db.Db) -> None:
    booking_id = await _due_booking(database)
    owed = await get_owed(database, booking_id)
    assert owed is not None
    with pytest.raises(AppError) as caught:
        await mark_booking_sent(database, booking_id, "venmo", owed["amountCents"] + 100)
    assert caught.value.details and caught.value.details.get("reason") == "amount_changed"
    assert caught.value.details.get("amountCents") == owed["amountCents"]
    assert "changed to" in caught.value.message
    still = await get_owed(database, booking_id)
    assert still is not None
    assert still["sentAt"] is None


async def test_nothing_owed_conflicts(database: db.Db) -> None:
    booking_id = await _due_booking(database)
    owed = await get_owed(database, booking_id)
    assert owed is not None
    await mark_booking_sent(database, booking_id, "venmo", owed["amountCents"])
    await database.query("UPDATE bookings SET payment_status = 'paid', price_cents = 0 WHERE id = $1", [booking_id])
    with pytest.raises(AppError) as caught:
        await mark_booking_sent(database, booking_id, "venmo", 0)
    assert caught.value.details and caught.value.details.get("reason") == "nothing_owed"
