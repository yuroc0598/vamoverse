from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one

if TYPE_CHECKING:
    from app.domains.availability.types import StoredHour
    from app.domains.coaches.types import SavedHour, TimeOff


async def list_hours(db: Db, provider_id: str) -> list[SavedHour]:
    return await db.query(
        """SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId"
     FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id""",
        [provider_id],
    )


async def gap_of(db: Db, provider_id: str) -> int:
    row = await maybe_one(db, "SELECT gap_minutes AS gap FROM providers WHERE id = $1", [provider_id])
    assert row is not None
    return row["gap"]


async def lock_provider(db: Db, provider_id: str) -> None:
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [provider_id])


async def stored_hours(db: Db, provider_id: str) -> list[StoredHour]:
    return await db.query(
        """SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit"
       FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id FOR UPDATE""",
        [provider_id],
    )


async def skip_counts(db: Db, provider_id: str) -> dict[str, int]:
    rows = await db.query(
        """SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", count(*)::int AS n FROM provider_availability_skips WHERE provider_id = $1 GROUP BY 1, 2""",
        [provider_id],
    )
    return {f"{r['weekday']}:{r['startTime']}": r["n"] for r in rows}


async def delete_hour(db: Db, provider_id: str, weekday: int, start: str) -> None:
    await db.query(
        "DELETE FROM provider_hours WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time",
        [provider_id, weekday, start],
    )


async def update_hour(db: Db, provider_id: str, weekday: int, start: str, end: str, court_id: str | None, explicit: bool) -> None:
    await db.query(
        "UPDATE provider_hours SET end_time = $4, court_id = $5, court_explicit = $6 WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time",
        [provider_id, weekday, start, end, court_id, explicit],
    )


async def insert_hour(db: Db, provider_id: str, weekday: int, start: str, end: str, court_id: str | None, explicit: bool, hour_id: str) -> None:
    await db.query(
        "INSERT INTO provider_hours (provider_id, weekday, start_time, end_time, court_id, court_explicit, id) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [provider_id, weekday, start, end, court_id, explicit, hour_id],
    )


async def set_gap(db: Db, provider_id: str, gap: int) -> None:
    await db.query("UPDATE providers SET gap_minutes = $2 WHERE id = $1", [provider_id, gap])


async def bump_revision(db: Db, provider_id: str) -> None:
    await db.query("UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1", [provider_id])


async def courts_exist(db: Db, provider_id: str, ids: list[str]) -> int:
    return len(await db.query("SELECT id FROM courts WHERE provider_id = $1 AND id = ANY($2)", [provider_id, ids]))


async def insert_time_off(
    db: Db, time_off_id: str, provider_id: str, starts_at: datetime, ends_at: datetime, weekly: bool, until: str | None, note: str | None
) -> None:
    await db.query(
        "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, repeat_until, note) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [time_off_id, provider_id, starts_at, ends_at, weekly, until, note],
    )


async def delete_time_off(db: Db, provider_id: str, time_off_id: str) -> list[dict]:
    return await db.query("DELETE FROM provider_time_off WHERE id = $1 AND provider_id = $2 RETURNING id", [time_off_id, provider_id])


async def list_time_off(db: Db, provider_id: str) -> list[TimeOff]:
    return await db.query(
        'SELECT id, starts_at AS "startsAt", ends_at AS "endsAt", weekly, repeat_until::text AS until, note FROM provider_time_off WHERE provider_id = $1 ORDER BY starts_at, ends_at, id',
        [provider_id],
    )


async def overlapping_time_off(db: Db, provider_id: str, from_: datetime, to: datetime) -> list[TimeOff]:
    return await db.query(
        """SELECT id, starts_at AS "startsAt", ends_at AS "endsAt", weekly, repeat_until::text AS until, note FROM provider_time_off
     WHERE provider_id = $1 AND starts_at < $3 AND (ends_at > $2 OR weekly)""",
        [provider_id, from_, to],
    )


async def find_time_off(db: Db, provider_id: str, time_off_id: str) -> TimeOff | None:
    rows = await list_time_off(db, provider_id)
    return next((b for b in rows if b["id"] == time_off_id), None)
