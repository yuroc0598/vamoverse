from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.core.ids import new_id
from app.domains.schedule.service import sessions as sessions_svc
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    return placed["booking"]["id"]


async def test_offered_past_filters_months_and_received(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    older = await world.lesson(teacher, audience="all", capacity=10, priceCents=4000, methods=["cash"])
    newer = await world.lesson(teacher, audience="all", capacity=10, priceCents=4000, methods=["cash"], title="Clinic new")
    old_id = await _session_id(older["offering"]["id"])
    new_sid = await _session_id(newer["offering"]["id"])
    old_booking = await _book_as(parent, old_id, "Noah", 2016)
    new_booking = await _book_as(parent, new_sid, "Leo", 2017)
    await db.db.query(
        "INSERT INTO outside_receipts (id, provider_id, booking_id, amount_cents, method, received_at) VALUES ($1, $2, $3, 4000, 'venmo', now())",
        [new_id("rc"), teacher["providerId"], old_booking],
    )
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external' WHERE id = $1", [old_booking])
    await db.db.query("UPDATE bookings SET pay_method = 'venmo', payment_status = 'due' WHERE id = $1", [new_booking])
    await db.db.query("UPDATE sessions SET starts_at = '2026-11-15T18:00:00+00:00', ends_at = '2026-11-15T19:00:00+00:00' WHERE id = $1", [old_id])
    await db.db.query("UPDATE sessions SET starts_at = '2026-12-10T18:00:00+00:00', ends_at = '2026-12-10T19:00:00+00:00' WHERE id = $1", [new_sid])
    camp = await world.camp(teacher, audience="all")
    [first] = await db.db.query("SELECT min(starts_at) AS at FROM event_days WHERE event_id = $1", [camp["event"]["id"]])
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + ('2026-11-20T17:00:00+00:00'::timestamptz - $2::timestamptz),"
        " ends_at = ends_at + ('2026-11-20T17:00:00+00:00'::timestamptz - $2::timestamptz) WHERE event_id = $1",
        [camp["event"]["id"], first["at"]],
    )

    everything = await sessions_svc.offered_sessions(db.db, teacher["providerId"], "past")
    by_id = {r["id"]: r for r in everything}
    assert by_id[old_id]["totalCents"] == 4000
    assert by_id[old_id]["receivedCents"] == 4000
    assert by_id[new_sid]["totalCents"] == 4000
    assert by_id[new_sid]["receivedCents"] == 0
    assert camp["event"]["id"] in by_id
    december = await sessions_svc.offered_sessions(db.db, teacher["providerId"], "past", "2026-12-01", "2026-12-31")
    assert [r["id"] for r in december] == [new_sid]
    assert await sessions_svc.offered_past_months(db.db, teacher["providerId"]) == [
        {"year": 2026, "month": 12, "count": 1},
        {"year": 2026, "month": 11, "count": 2},
    ]
    with pytest.raises(AppError, match="after the last day"):
        await sessions_svc.offered_sessions(db.db, teacher["providerId"], "past", "2026-12-31", "2026-12-01")
