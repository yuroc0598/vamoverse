from __future__ import annotations

from app.domains.bookings.repo.invites import ghost_exclude_sql

BOOKED_START_SQL = """SELECT to_char(s.starts_at AT TIME ZONE pr.timezone, 'HH24:MI') AS time, count(*) AS n FROM sessions s JOIN providers pr ON pr.id = s.provider_id
     WHERE s.provider_id = $1 AND s.status <> 'cancelled' AND s.starts_at > $2::timestamptz - interval '60 days' AND s.starts_at < $2::timestamptz + interval '60 days'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """


def booked_start_sql(live_booking_sql: str) -> str:
    return BOOKED_START_SQL + live_booking_sql + ") GROUP BY 1 ORDER BY n DESC, time LIMIT 1"


USUAL_FALLBACK_SQL = """SELECT time FROM (
       SELECT to_char(s.starts_at AT TIME ZONE pr.timezone, 'HH24:MI') AS time FROM sessions s JOIN providers pr ON pr.id = s.provider_id
       WHERE s.provider_id = $1 AND s.status <> 'cancelled' AND s.starts_at > $2::timestamptz - interval '60 days' AND s.starts_at <= $2::timestamptz
       UNION ALL
       SELECT to_char(o.start_time, 'HH24:MI') FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' AND o.repeat_weekdays IS NOT NULL
     ) t GROUP BY time ORDER BY count(*) DESC, time LIMIT 1"""

BUSY_SQL = (
    """SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s JOIN offerings so ON so.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2
       AND NOT ($4::boolean AND so.booked_from_availability AND NOT EXISTS (SELECT 1 FROM bookings sb WHERE sb.session_id = s.id AND sb.status NOT IN ('cancelled','late_cancelled','expired','declined','withdrawn','superseded')))
       AND """
    + ghost_exclude_sql("s")
    + """
     UNION ALL
     SELECT d.starts_at, d.ends_at FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)"""
)
