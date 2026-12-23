from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.availability.types import HourRow, OnceRow, PersonalSpan, ProviderRow
from app.domains.events.repo.coverage import reg_days_sql


async def load_provider(db: Db, provider_id: str) -> ProviderRow | None:
    return await maybe_one(
        db,
        """SELECT user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes",
       hitting_minutes AS "hittingMinutes", gap_minutes AS "gapMinutes", availability_revision::text AS revision
     FROM providers WHERE id = $1""",
        [provider_id],
    )


async def list_rules(db: Db, provider_id: str) -> list[HourRow]:
    return await db.query(
        """SELECT id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
       court_id AS "courtId", court_explicit AS "courtExplicit", starts_on::text AS "startsOn"
     FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id""",
        [provider_id],
    )


async def list_skips(db: Db, provider_id: str, from_: str, to: str) -> list[dict[str, Any]]:
    return await db.query(
        """SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", on_date::text AS "onDate"
     FROM provider_availability_skips WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3""",
        [provider_id, from_, to],
    )


async def list_once(db: Db, provider_id: str, from_: str, to: str) -> list[OnceRow]:
    return await db.query(
        """SELECT id, on_date::text AS "onDate", to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
       court_id AS "courtId", court_explicit AS "courtExplicit"
     FROM provider_availability_once WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3 ORDER BY on_date, start_time, id""",
        [provider_id, from_, to],
    )


async def list_weekly_time_off(db: Db, provider_id: str) -> list[dict[str, Any]]:
    return await db.query('SELECT id, starts_at AS "startsAt", ends_at AS "endsAt" FROM provider_time_off WHERE provider_id = $1 AND weekly', [provider_id])


async def personal_lessons(db: Db, user_id: str, from_: datetime, to: datetime) -> list[PersonalSpan]:
    return await db.query(
        """SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers cp ON cp.id = b.provider_id JOIN players p ON p.id = b.player_id
     WHERE p.user_id = $1 AND cp.user_id <> $1 AND b.status = 'confirmed' AND s.status = 'scheduled'
       AND s.starts_at < $3 AND s.ends_at > $2""",
        [user_id, from_, to],
    )


async def personal_event_days(db: Db, user_id: str, from_: datetime, to: datetime) -> list[PersonalSpan]:
    return await db.query(
        f"""SELECT d.starts_at AS "startsAt", d.ends_at AS "endsAt"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY({reg_days_sql("r", "o")})
     JOIN events e ON e.id = r.event_id JOIN players p ON p.id = r.player_id
     WHERE p.user_id = $1 AND r.status = 'confirmed' AND d.status = 'scheduled' AND e.status IN ('published', 'completed')
       AND d.starts_at < $3 AND d.ends_at > $2""",
        [user_id, from_, to],
    )
