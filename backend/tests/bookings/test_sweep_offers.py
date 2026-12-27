from __future__ import annotations

from typing import Any

from app.core import db
from app.core.db import tx
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.sweep import release_expired_holds
from app.domains.schedule.service.sessions import require_session
from tests import world


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def test_read_sweep_releases_a_dead_offer(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    first = await world.booked(await world.player("First Fran"), session["id"], method="venmo")
    second = await world.booked(await world.player("Second Sam"), session["id"], method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    first_id, second_id = first["booking"]["id"], second["booking"]["id"]
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [first_id])
    await release_expired_holds(db.db)
    [one] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first_id])
    [two] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [second_id])
    assert (one["status"], two["status"]) == ("expired", "offered")


async def test_read_sweep_leaves_a_live_offer(database: db.Db) -> None:
    teacher = await _coach("Live Len")
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    first = await world.booked(await world.player("First Fran"), session["id"], method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    await release_expired_holds(db.db)
    [one] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first["booking"]["id"]])
    assert one["status"] == "offered"
