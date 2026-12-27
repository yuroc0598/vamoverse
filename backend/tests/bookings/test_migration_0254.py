from __future__ import annotations

from uuid import uuid4

from app.core import db
from app.migrate import MIGRATIONS
from tests import world


async def _run_migration_twice() -> None:
    sql = (MIGRATIONS / "0254_admit_card_forget.sql").read_text()
    await db.db.query(sql)
    await db.db.query(sql)


async def _paid_booking(teacher: dict, payer: dict, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="venmo")
    return made["booking"]["id"]


async def _payment(booking_id: str, teacher: dict, payer: dict, status: str) -> None:
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 4000, 'checkout', $5, 'dev', $6)",
        [f"pay_{uuid4().hex[:12]}", teacher["providerId"], payer["userId"], booking_id, status, f"key_{uuid4().hex[:12]}"],
    )


async def _choice(booking_id: str) -> tuple:
    [row] = await db.db.query("SELECT pay_method, card_timing FROM bookings WHERE id = $1", [booking_id])
    return (row["pay_method"], row["card_timing"])


async def _legacy_card(booking_id: str, timing: str | None = "at_booking") -> None:
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = $2 WHERE id = $1", [booking_id, timing])


async def test_0254_repairs_only_unpayable_card_dues(database: db.Db) -> None:
    teacher = await world.coach("Migrate Max")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=40, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    pam = await world.player("Plain Pam")
    plain = await _paid_booking(teacher, pam, session["id"])
    await _legacy_card(plain)
    cid = await world.player("Cancel Cid")
    canceled = await _paid_booking(teacher, cid, session["id"])
    await _legacy_card(canceled)
    await _payment(canceled, teacher, cid, "canceled")
    paula = await world.player("Pend Paula")
    pending = await _paid_booking(teacher, paula, session["id"])
    await _legacy_card(pending)
    await _payment(pending, teacher, paula, "pending")
    phil = await world.player("Fail Phil")
    failed = await _paid_booking(teacher, phil, session["id"])
    await _legacy_card(failed)
    await _payment(failed, teacher, phil, "failed")
    dan = await world.player("Done Dan")
    done = await _paid_booking(teacher, dan, session["id"])
    await _legacy_card(done)
    await _payment(done, teacher, dan, "succeeded")
    dee = await world.player("Day Dee")
    day_before = await _paid_booking(teacher, dee, session["id"])
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before' WHERE id = $1", [day_before])
    venmo = await _paid_booking(teacher, await world.player("Ven Vera"), session["id"])
    await _run_migration_twice()
    assert await _choice(plain) == (None, None)
    assert await _choice(canceled) == (None, None)
    assert await _choice(pending) == ("card", "at_booking")
    assert await _choice(failed) == ("card", "at_booking")
    assert await _choice(done) == ("card", "at_booking")
    assert await _choice(day_before) == ("card", "day_before")
    assert await _choice(venmo) == ("venmo", None)
