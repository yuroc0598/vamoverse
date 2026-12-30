from __future__ import annotations

LIVE_BOOKING_SQL = "('held','invited','confirmed','offered','attended','no_show')"

OFFERING_COLUMNS = """o.id, o.provider_id AS "providerId", o.kind, o.title, o.description, o.discipline, o.audience,
  o.age_min AS "ageMin", o.age_max AS "ageMax",
  o.capacity, o.price_cents AS "priceCents", o.pay_methods AS methods, o.card_timing AS "cardTiming", o.accepts_credits AS "acceptsCredits",
  o.level_system AS "levelSystem", o.level_min AS "levelMin", o.level_max AS "levelMax", o.level_tiers AS "levelTiers", o.visibility,
  o.court_id AS "courtId", o.location_name AS "locationName", o.location_note AS "locationNote", o.timezone,
  o.start_date AS "startDate", to_char(o.start_time, 'HH24:MI') AS "startTime", o.duration_minutes AS "durationMinutes",
  o.slots_per_day AS "slotsPerDay", o.repeat_weekdays AS "repeatWeekdays", o.repeat_every_weeks AS "repeatEveryWeeks",
  o.end_date AS "endDate", o.status, o.chat_mode AS chat, o.archive_after_weeks AS "archiveAfterWeeks"
"""

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

OFFERING_NAMES_SQL = """SELECT b.offering_id AS "offeringId", string_agg(DISTINCT b.player_name, ', ') AS names FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.provider_id = $1 AND s.starts_at > $2::timestamptz AND b.status IN ('held','invited','confirmed','offered') GROUP BY b.offering_id"""


def students_sql(open_sql: str) -> str:
    return (
        """SELECT DISTINCT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id
    WHERE b.offering_id = $1 AND b.player_id IS NOT NULL AND b.status IN """
        + open_sql
        + " AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'"
    )


CANCELLED_DAYS_SQL = """SELECT starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND status = 'cancelled' AND NOT series_cancel AND starts_at > $2::timestamptz
     UNION ALL SELECT s.original_starts_at FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.id = $1 AND s.original_starts_at > $2::timestamptz
       AND (s.status = 'scheduled' AND (s.original_starts_at AT TIME ZONE o.timezone)::date <> (s.starts_at AT TIME ZONE o.timezone)::date
         OR ($3 AND s.status = 'cancelled' AND NOT s.series_cancel))"""

REMOVED_DAYS_SQL = """SELECT s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.id = $1 AND s.status = 'cancelled' AND s.series_cancel AND s.starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM sessions l WHERE l.offering_id = o.id AND l.status = 'scheduled'
         AND (l.starts_at AT TIME ZONE o.timezone)::date = (s.starts_at AT TIME ZONE o.timezone)::date)"""

KEPT_DAYS_SQL = """SELECT starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz
     AND (detached OR original_starts_at IS NOT NULL)"""

INSERT_SESSION_SQL = """INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (offering_id, starts_at) WHERE status <> 'cancelled' DO NOTHING"""

TOUCH_GENERATED_SQL = "UPDATE offerings SET generated_through = $2 WHERE id = $1"

GAPS_SESSIONS_SQL = """SELECT starts_at AS "startsAt", status, series_cancel AS "seriesCancel", cancel_reason AS reason FROM sessions WHERE offering_id = $1 AND starts_at > $3::timestamptz AND starts_at <= $2"""

SKIPS_SQL = "SELECT date::text, reason, detail FROM series_skips WHERE offering_id = $1"


GET_OFFERING_SQL = f"SELECT {OFFERING_COLUMNS} FROM offerings o WHERE o.id = $1"


LIST_OFFERINGS_SQL = f"SELECT {OFFERING_COLUMNS} FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' ORDER BY o.created_at DESC, o.id DESC"


EVENT_OVERLAPS_SQL = """SELECT DISTINCT e.id AS "eventId", e.title, d.date::text AS date
     FROM sessions s JOIN event_days d ON d.starts_at < s.ends_at AND d.ends_at > s.starts_at AND d.status = 'scheduled'
     JOIN events e ON e.id = d.event_id AND e.status IN ('draft','published')
     JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers hp ON hp.user_id = h.user_id AND hp.id = $1
     WHERE s.offering_id = $2 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz
     ORDER BY date LIMIT 20"""

INSERT_OFFERING_SQL = """INSERT INTO offerings (id, provider_id, kind, title, description, discipline, audience, capacity, price_cents,
         pay_methods, accepts_credits, level_system, level_min, level_max, visibility, court_id, location_name,
         location_note, timezone, start_date, start_time, duration_minutes, slots_per_day, repeat_weekdays,
         repeat_every_weeks, end_date, level_tiers, card_timing, age_min, age_max)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)"""


GENERATED_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at"

EXTEND_CANDIDATES_SQL = (
    "SELECT " + OFFERING_COLUMNS + ', o.generated_through AS "generatedThrough" FROM offerings o '
    "WHERE o.status = 'active' AND o.repeat_weekdays IS NOT NULL AND (o.end_date IS NULL OR o.end_date >= CURRENT_DATE)"
)
