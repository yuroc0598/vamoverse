from __future__ import annotations

from typing import Any

import pytest

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import request_offers as offers_svc
from app.domains.bookings.service import roster as roster_svc
from app.domains.bookings.service.allocation import admit_booking, promote_waitlist
from app.domains.schedule.service.sessions import get_session, require_session
from tests import world


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _full_class(teacher: Any, capacity: int = 1) -> str:
    group = await world.lesson(teacher, capacity=capacity, priceCents=4000, methods=["venmo"])
    session_id = await _session_id(group["offering"]["id"])
    for seat in range(capacity):
        await world.booked(await world.player(f"Seat Sam{seat}"), session_id, method="venmo")
    return session_id


async def _offer_first(session_id: str, only: str | None = None) -> None:
    async with tx() as t:
        if only is None:
            await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        else:
            await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [only])
        await promote_waitlist(t, await require_session(t, session_id))


async def _expire(booking_id: str) -> None:
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])


async def _names(session_id: str, teacher: Any) -> list[tuple[str, str | None]]:
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    return [(r["playerName"], r["state"]) for r in rows]


async def test_dead_offer_row_leaves_the_roster(database: db.Db) -> None:
    teacher = await _coach()
    session_id = await _full_class(teacher)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    maya = await world.booked(await world.player("Maya Chen"), session_id, method="venmo")
    await _offer_first(session_id)
    kate_id, maya_id = kate["booking"]["id"], maya["booking"]["id"]
    assert [n for n, _ in await _names(session_id, teacher)].count("Kate Moss") == 1
    await _expire(kate_id)
    assert await _names(session_id, teacher) == [("Maya Chen", "waiting"), ("Seat Sam0", None)]
    family = await cards_svc.read_wait_place(db.db, kate_id, "family")
    assert (family["state"], family["endReason"]) == ("ended", "expired")
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [maya_id])
    assert row["status"] == "waitlisted"


async def test_live_offer_row_stays_with_its_end_time(database: db.Db) -> None:
    teacher = await _coach("Live Len")
    session_id = await _full_class(teacher)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    await _offer_first(session_id)
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    [kate_row] = [r for r in rows if r["playerName"] == "Kate Moss"]
    assert kate_row["state"] == "offered"
    assert kate_row["heldUntil"] is not None
    assert kate["booking"]["id"] == kate_row["bookingId"]


async def test_dead_offer_frees_every_count(database: db.Db) -> None:
    teacher = await _coach("Count Cal")
    session_id = await _full_class(teacher, capacity=2)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    [seat] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_name = 'Seat Sam0'", [session_id])
    await _offer_first(session_id, only=seat["id"])
    kate_id = kate["booking"]["id"]
    await _expire(kate_id)
    async with tx() as t:
        counts = await cards_svc.klass_counts(t, await require_session(t, session_id))
    assert counts == {"booked": 1, "spotsLeft": 1, "offeredHeld": 0}
    session = await get_session(db.db, session_id)
    assert session is not None
    assert session["seatsTaken"] == counts["booked"] == 1
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    assert [(r["playerName"], r["state"]) for r in rows] == [("Seat Sam1", "booked"), ("Seat Sam0", None)]


async def test_stale_remove_says_the_offer_expired(database: db.Db) -> None:
    teacher = await _coach("Remove Ron")
    session_id = await _full_class(teacher)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    maya = await world.booked(await world.player("Maya Chen"), session_id, method="venmo")
    await _offer_first(session_id)
    kate_id, maya_id = kate["booking"]["id"], maya["booking"]["id"]
    await _expire(kate_id)
    place = await cards_svc.read_wait_place(db.db, kate_id, "coach")
    with pytest.raises(AppError) as stale:
        await offers_svc.remove_from_waitlist_checked(db.db, kate_id, place["version"])
    assert stale.value.reason == "offer_expired"
    assert stale.value.message == "Kate’s offer expired, so Kate isn’t on the waitlist any more."
    assert stale.value.details["place"]["state"] == "ended"
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [maya_id])
    assert row["status"] == "offered"


async def test_stale_admit_says_the_offer_expired(database: db.Db) -> None:
    teacher = await _coach("Admit Ann")
    assert teacher["providerId"] is not None
    session_id = await _full_class(teacher)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    await world.booked(await world.player("Maya Chen"), session_id, method="venmo")
    await _offer_first(session_id)
    kate_id = kate["booking"]["id"]
    await _expire(kate_id)
    with pytest.raises(AppError) as stale:
        async with tx() as t:
            await admit_booking(t, teacher["providerId"], kate_id)
    assert stale.value.reason == "offer_expired"
    assert stale.value.message == "Kate’s offer expired, so Kate isn’t on the waitlist any more."


async def test_dead_invite_keeps_today(database: db.Db) -> None:
    teacher = await _coach("Invite Ian")
    session_id = await _full_class(teacher)
    kate = await world.booked(await world.player("Kate Moss"), session_id, method="venmo")
    kate_id = kate["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'invited', offer_expires_at = now() - interval '1 minute' WHERE id = $1", [kate_id])
    assert await _names(session_id, teacher) == [("Seat Sam0", "booked"), ("Kate Moss", "invited")]
    async with tx() as t:
        counts = await cards_svc.klass_counts(t, await require_session(t, session_id))
    assert counts == {"booked": 2, "spotsLeft": 0, "offeredHeld": 1}
