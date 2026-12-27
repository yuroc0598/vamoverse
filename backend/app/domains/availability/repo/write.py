from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.availability.types import BlockOnce, BlockRule, BlockSession, BlockSkip, ProviderRow, WeeklyHour
from app.domains.bookings.repo.invites import ghost_exclude_sql

HOURS_COLUMNS = """id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
  court_id AS "courtId", court_explicit AS "courtExplicit", starts_on::text AS "startsOn"
"""


async def lock_provider_row(t: Db, provider_id: str) -> dict[str, Any] | None:
    await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [provider_id])
    return await maybe_one(
        t, 'SELECT availability_revision::text AS revision, user_id AS "userId", timezone AS zone FROM providers WHERE id = $1 FOR UPDATE', [provider_id]
    )


async def provider_offer(t: Db, provider_id: str) -> ProviderRow | None:
    return await maybe_one(
        t,
        """SELECT offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes",
       hitting_minutes AS "hittingMinutes", gap_minutes AS "gapMinutes", user_id AS "userId", availability_revision::text AS revision
     FROM providers WHERE id = $1""",
        [provider_id],
    )


async def current_gap(t: Db, provider_id: str) -> int | None:
    row = await maybe_one(t, "SELECT gap_minutes AS gap FROM providers WHERE id = $1", [provider_id])
    return row["gap"] if row is not None else None


async def set_gap(t: Db, provider_id: str, gap: int) -> None:
    await t.query("UPDATE providers SET gap_minutes = $2, availability_revision = availability_revision + 1 WHERE id = $1", [provider_id, gap])


async def bump_revision(t: Db, provider_id: str) -> None:
    await t.query("UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1", [provider_id])


async def hour_rule_by_id(t: Db, provider_id: str, rule_id: str) -> dict[str, Any] | None:
    return await maybe_one(t, f"SELECT {HOURS_COLUMNS} FROM provider_hours WHERE provider_id = $1 AND id = $2", [provider_id, rule_id])


async def hour_rule_by_legacy(t: Db, provider_id: str, weekday: int, start: str) -> dict[str, Any] | None:
    return await maybe_one(
        t,
        f"SELECT {HOURS_COLUMNS} FROM provider_hours WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time",
        [provider_id, weekday, start],
    )


async def once_rule_by_id(t: Db, provider_id: str, rule_id: str) -> dict[str, Any] | None:
    return await maybe_one(
        t,
        """SELECT id, on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
       court_id AS "courtId", court_explicit AS "courtExplicit"
     FROM provider_availability_once WHERE provider_id = $1 AND id = $2""",
        [provider_id, rule_id],
    )


async def skip_dates(t: Db, provider_id: str, weekday: int, start_time: str) -> list[str]:
    rows = await t.query(
        """SELECT on_date::text AS date FROM provider_availability_skips
     WHERE provider_id = $1 AND weekday = $2 AND rule_start_time = ($3 || ':00')::time ORDER BY on_date""",
        [provider_id, weekday, start_time],
    )
    return [row["date"] for row in rows]


async def assign_hour_id(t: Db, provider_id: str, weekday: int, rule_id: str, start_time: str) -> None:
    await t.query(
        "UPDATE provider_hours SET id = $3 WHERE provider_id = $1 AND weekday = $2 AND start_time = ($4 || ':00')::time AND id IS NULL",
        [provider_id, weekday, rule_id, start_time],
    )


async def add_skip(t: Db, provider_id: str, weekday: int, start_time: str, date: str) -> None:
    await t.query(
        "INSERT INTO provider_availability_skips (provider_id, weekday, rule_start_time, on_date) VALUES ($1, $2, ($3 || ':00')::time, $4) ON CONFLICT DO NOTHING",
        [provider_id, weekday, start_time, date],
    )


async def delete_hours_rule(t: Db, provider_id: str, weekday: int, start_time: str) -> None:
    await t.query("DELETE FROM provider_hours WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time", [provider_id, weekday, start_time])


async def delete_once_rule(t: Db, provider_id: str, rule_id: str) -> None:
    await t.query("DELETE FROM provider_availability_once WHERE provider_id = $1 AND id = $2", [provider_id, rule_id])


async def insert_weekly_hour(t: Db, hour: WeeklyHour) -> None:
    await t.query(
        """INSERT INTO provider_hours (provider_id, weekday, start_time, end_time, court_id, court_explicit, starts_on, id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)""",
        [hour.provider_id, hour.weekday, hour.start_time, hour.end_time, hour.court_id, hour.explicit, hour.anchor, hour.rule_id],
    )


async def insert_once_availability(
    t: Db,
    row_id: str,
    provider_id: str,
    date: str,
    start_time: str,
    end_time: str,
    court_id: str | None,
    explicit: bool,
) -> None:
    await t.query(
        """INSERT INTO provider_availability_once (id, provider_id, on_date, start_time, end_time, court_id, court_explicit)
     VALUES ($1, $2, $3, $4, $5, $6, $7)""",
        [row_id, provider_id, date, start_time, end_time, court_id, explicit],
    )


async def scan_sessions(t: Db, provider_id: str, from_: datetime, to: datetime) -> list[dict[str, Any]]:
    return await t.query(
        """SELECT starts_at AS start, ends_at AS "end" FROM sessions
     WHERE provider_id = $1 AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 AND """
        + ghost_exclude_sql("sessions"),
        [provider_id, from_, to],
    )


async def scan_event_days(t: Db, provider_id: str, from_: datetime, to: datetime) -> list[dict[str, Any]]:
    return await t.query(
        """SELECT d.starts_at AS start, d.ends_at AS "end" FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)""",
        [provider_id, from_, to],
    )


async def scan_rules(t: Db, provider_id: str, weekday: int) -> list[dict[str, Any]]:
    return await t.query(
        """SELECT id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime"
     FROM provider_hours WHERE provider_id = $1 AND weekday = $2""",
        [provider_id, weekday],
    )


async def scan_onces(t: Db, provider_id: str, first: str, last: str) -> list[dict[str, Any]]:
    return await t.query(
        """SELECT on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime"
     FROM provider_availability_once WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3""",
        [provider_id, first, last],
    )


async def block_sessions(t: Db, provider_id: str, from_: datetime, to: datetime) -> list[BlockSession]:
    return await t.query(
        """SELECT s.starts_at AS start, s.ends_at AS "end", o.title FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2 AND """
        + ghost_exclude_sql("s")
        + """
     UNION ALL
     SELECT d.starts_at, d.ends_at, CASE WHEN e.status = 'published' THEN e.title END FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)""",
        [provider_id, from_, to],
    )


async def block_rules(t: Db, provider_id: str) -> list[BlockRule]:
    return await t.query(
        """SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
       starts_on::text AS "startsOn", id FROM provider_hours WHERE provider_id = $1""",
        [provider_id],
    )


async def block_skips(t: Db, provider_id: str, dates: list[str]) -> list[BlockSkip]:
    return await t.query(
        """SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", on_date::text AS "onDate"
     FROM provider_availability_skips WHERE provider_id = $1 AND on_date = ANY($2::date[])""",
        [provider_id, dates],
    )


async def block_onces(t: Db, provider_id: str, dates: list[str]) -> list[BlockOnce]:
    return await t.query(
        """SELECT on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime"
     FROM provider_availability_once WHERE provider_id = $1 AND on_date = ANY($2::date[])""",
        [provider_id, dates],
    )


async def insert_time_off(
    t: Db,
    row_id: str,
    provider_id: str,
    starts: datetime,
    ends: datetime,
    weekly: bool,
    until: str | None,
    note: str | None,
) -> None:
    await t.query(
        """INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, repeat_until, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)""",
        [row_id, provider_id, starts, ends, weekly, until, note],
    )
