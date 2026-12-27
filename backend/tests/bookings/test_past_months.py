from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.bookings.service import queries as queries_svc
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    return placed["booking"]["id"]


async def test_past_bookings_take_a_range_and_name_their_months(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    older = await world.lesson(teacher, audience="all", capacity=10)
    newer = await world.lesson(teacher, audience="all", capacity=10, title="Clinic new")
    old_id = await _session_id(older["offering"]["id"])
    new_id = await _session_id(newer["offering"]["id"])
    await _book_as(parent, old_id, "Noah", 2016)
    await _book_as(parent, new_id, "Leo", 2017)
    await db.db.query("UPDATE sessions SET starts_at = '2026-11-15T18:00:00+00:00', ends_at = '2026-11-15T19:00:00+00:00' WHERE id = $1", [old_id])
    await db.db.query("UPDATE sessions SET starts_at = '2026-12-10T18:00:00+00:00', ends_at = '2026-12-10T19:00:00+00:00' WHERE id = $1", [new_id])

    everything = await queries_svc.list_my_bookings(db.db, parent["userId"], "past")
    assert [b["playerName"] for b in everything] == ["Leo Kim", "Noah Kim"]
    december = await queries_svc.list_my_bookings(db.db, parent["userId"], "past", "2026-12-01", "2026-12-31")
    assert [b["playerName"] for b in december] == ["Leo Kim"]
    november = await queries_svc.list_my_bookings(db.db, parent["userId"], "past", None, "2026-11-30")
    assert [b["playerName"] for b in november] == ["Noah Kim"]
    assert await queries_svc.list_my_bookings(db.db, parent["userId"], "upcoming") == []
    assert await queries_svc.past_months(db.db, parent["userId"]) == [
        {"year": 2026, "month": 12, "count": 1},
        {"year": 2026, "month": 11, "count": 1},
    ]
    with pytest.raises(AppError, match="after the last day"):
        await queries_svc.list_my_bookings(db.db, parent["userId"], "past", "2026-12-31", "2026-12-01")
