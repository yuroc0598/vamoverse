from __future__ import annotations

from app.core import db
from app.core.db import tx
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.schedule.service.sessions import require_session
from tests import world


async def test_wait_place_carries_the_cancel_rule(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_plc', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com', cancel_window_hours = 24 WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    seat = await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    waiter = await world.booked(await world.player("Wait Wendy"), session["id"], method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    place = await cards_svc.read_wait_place(db.db, waiter["booking"]["id"], "family")
    assert place["state"] == "offered"
    assert place["cancelWindowHours"] == 24
    assert place["cancelState"] == "free_until"
    assert place["lateCancelCents"] == 2000
    assert place["freeCancelUntil"] is not None
