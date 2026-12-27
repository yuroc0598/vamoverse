from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.events.service.refunds import registration_owed
from app.domains.events.service.registration_records import get_registration
from app.domains.events.service.sent import mark_registration_sent
from tests import world


async def _due_registration(database: db.Db) -> str:
    teacher = await world.coach()
    await database.query("UPDATE providers SET venmo_handle = 'coach-camp' WHERE id = $1", [teacher["providerId"]])
    person = await world.player()
    camp = await world.camp(teacher, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}])
    signed = await world.registered(person, camp)
    return signed["registration"]["id"]


async def _owed(database: db.Db, registration_id: str) -> int:
    reg = await get_registration(database, registration_id)
    assert reg is not None
    return registration_owed(reg)


async def test_seen_amount_matching_marks_sent(database: db.Db) -> None:
    registration_id = await _due_registration(database)
    owed = await _owed(database, registration_id)
    assert owed > 0
    await mark_registration_sent(database, registration_id, "venmo", owed)
    reg = await get_registration(database, registration_id)
    assert reg is not None
    assert reg["sentAt"] is not None


async def test_seen_amount_changed_conflicts_with_current(database: db.Db) -> None:
    registration_id = await _due_registration(database)
    owed = await _owed(database, registration_id)
    assert owed > 0
    with pytest.raises(AppError) as caught:
        await mark_registration_sent(database, registration_id, "venmo", owed + 100)
    assert caught.value.details and caught.value.details.get("reason") == "amount_changed"
    assert caught.value.details.get("amountCents") == owed
    assert "changed to" in caught.value.message
    reg = await get_registration(database, registration_id)
    assert reg is not None
    assert reg["sentAt"] is None


async def test_nothing_owed_conflicts(database: db.Db) -> None:
    registration_id = await _due_registration(database)
    owed = await _owed(database, registration_id)
    assert owed > 0
    await mark_registration_sent(database, registration_id, "venmo", owed)
    await database.query("UPDATE event_registrations SET payment_status = 'paid', price_cents = 0 WHERE id = $1", [registration_id])
    with pytest.raises(AppError) as caught:
        await mark_registration_sent(database, registration_id, "venmo", 0)
    assert caught.value.details and caught.value.details.get("reason") == "nothing_owed"
