from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one
from app.core.ids import new_id

if TYPE_CHECKING:
    from app.domains.coaches.types import Court

COURT_COLUMNS = """id, name, address, notes, booking_url AS "bookingUrl", booking_note AS "bookingNote", active, latitude, longitude,
  place_id AS "placeId", sort_order AS "sortOrder" """
DETAILS = ("name", "address", "notes", "bookingUrl", "bookingNote", "latitude", "longitude", "placeId", "active")
INSERT = f"""
INSERT INTO courts (id, provider_id, name, address, notes, booking_url, booking_note, latitude, longitude, place_id, active, sort_order)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, true), (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM courts WHERE provider_id = $2))
RETURNING {COURT_COLUMNS}"""
UPDATE = f"""
UPDATE courts SET name = $3, address = $4, notes = $5, booking_url = $6, booking_note = $7, latitude = $8, longitude = $9, place_id = $10,
  active = COALESCE($11, active)
WHERE id = $1 AND provider_id = $2 RETURNING {COURT_COLUMNS}"""
REORDER = """
UPDATE courts AS c SET sort_order = v.ord
FROM (SELECT id, ord FROM unnest($2::text[]) WITH ORDINALITY AS u(id, ord)) AS v WHERE c.provider_id = $1 AND c.id = v.id"""


async def list_courts(db: Db, provider_id: str, *, active_only: bool, manual_order: bool) -> list[Court]:
    only = " AND active" if active_only else ""
    order = "sort_order, name, id" if manual_order else "name, id"
    return await db.query(f"SELECT {COURT_COLUMNS} FROM courts WHERE provider_id = $1{only} ORDER BY {order}", [provider_id])


async def get_court(db: Db, provider_id: str, court_id: str, *, lock: bool = False) -> Court | None:
    only = " FOR UPDATE" if lock else ""
    return await maybe_one(db, f"SELECT {COURT_COLUMNS} FROM courts WHERE id = $1 AND provider_id = $2{only}", [court_id, provider_id])


async def add_court(db: Db, provider_id: str, court: Mapping[str, Any]) -> Court:
    return (await db.query(INSERT, [new_id("crt"), provider_id, *(court.get(name) for name in DETAILS)]))[0]


async def replace_court(db: Db, provider_id: str, court_id: str, court: Mapping[str, Any]) -> Court | None:
    return await maybe_one(db, UPDATE, [court_id, provider_id, *(court.get(name) for name in DETAILS)])


async def owned_ids(db: Db, provider_id: str) -> set[str]:
    return {row["id"] for row in await db.query("SELECT id FROM courts WHERE provider_id = $1", [provider_id])}


async def reorder(db: Db, provider_id: str, court_ids: list[str]) -> None:
    await db.query(REORDER, [provider_id, court_ids])


async def delete_court(db: Db, provider_id: str, court_id: str) -> bool:
    return bool(await db.query("DELETE FROM courts WHERE id = $1 AND provider_id = $2 RETURNING id", [court_id, provider_id]))
