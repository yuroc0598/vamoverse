from __future__ import annotations

from datetime import datetime, timedelta

from app.core import clock, db
from app.domains.payments.repo import core as core_repo
from app.domains.payments.service.core import MAX_CHARGE_ATTEMPTS, drop_scheduled_charge, move_scheduled_charge
from tests import world


async def _booking_with_charge(database: db.Db, charge_at: datetime | None) -> str:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = $2 WHERE id = $1", [teacher["providerId"], f"acct_{teacher['providerId'][-8:]}"]
    )
    person = await world.player()
    group = await world.lesson(teacher, priceCents=5500, methods=["cash"], audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"])
    bid = booking["booking"]["id"]
    await database.query(
        """INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key, charge_at,
           attempts) VALUES ($1, $2, $3, 'booking', $4, 5500, 'off_session', 'pending', 'dev', $1, $5, 0)""",
        [f"pay_{bid[-8:]}", teacher["providerId"], person["userId"], bid, charge_at],
    )
    return bid


async def _pending_ids(database: db.Db) -> list[str]:
    rows = await database.query(core_repo.PENDING_OFF_SESSION_ALL, [MAX_CHARGE_ATTEMPTS, clock.business_now()])
    return [r["id"] for r in rows]


async def test_future_charge_waits_past_and_null_run(database: db.Db) -> None:
    now = clock.business_now()
    future = await _booking_with_charge(database, now + timedelta(days=1))
    past = await _booking_with_charge(database, now - timedelta(days=1))
    null = await _booking_with_charge(database, None)
    ids = await _pending_ids(database)
    [fpast] = await database.query("SELECT id FROM payments WHERE booking_id = $1", [past])
    [fnull] = await database.query("SELECT id FROM payments WHERE booking_id = $1", [null])
    [ffuture] = await database.query("SELECT id FROM payments WHERE booking_id = $1", [future])
    assert fpast["id"] in ids
    assert fnull["id"] in ids
    assert ffuture["id"] not in ids


async def test_move_to_future_holds_move_to_past_releases(database: db.Db) -> None:
    bid = await _booking_with_charge(database, None)
    [pay] = await database.query("SELECT id FROM payments WHERE booking_id = $1", [bid])
    assert pay["id"] in await _pending_ids(database)
    future = clock.business_now() + timedelta(days=2)
    assert await move_scheduled_charge(database, booking_id=bid, new_charge_at=future) == 1
    assert pay["id"] not in await _pending_ids(database)
    past = clock.business_now() - timedelta(days=1)
    assert await move_scheduled_charge(database, booking_id=bid, new_charge_at=past) == 1
    assert pay["id"] in await _pending_ids(database)


async def test_drop_removes_from_pending_twice_safe(database: db.Db) -> None:
    bid = await _booking_with_charge(database, None)
    [pay] = await database.query("SELECT id FROM payments WHERE booking_id = $1", [bid])
    assert pay["id"] in await _pending_ids(database)
    assert await drop_scheduled_charge(database, booking_id=bid) == 1
    assert pay["id"] not in await _pending_ids(database)
    assert await drop_scheduled_charge(database, booking_id=bid) == 0
