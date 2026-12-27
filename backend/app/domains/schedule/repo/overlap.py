from __future__ import annotations

GONE_SQL = "('cancelled','late_cancelled','expired','declined','withdrawn','superseded')"

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

EVENT_DAYS_SQL = (
    """SELECT n.id AS "sessionId", n.starts_at AS "startsAt", e.title, d.starts_at AS "dayStarts", d.ends_at AS "dayEnds", oo.timezone,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = n.id AND b.status NOT IN """
    + GONE_SQL
    + """) AS booked
     FROM sessions n JOIN offerings oo ON oo.id = n.offering_id
     JOIN event_days d ON d.starts_at < n.ends_at AND d.ends_at > n.starts_at AND d.status = 'scheduled'
     JOIN events e ON e.id = d.event_id AND e.status = 'published'
     WHERE n.provider_id = $1 AND n.id = ANY($2) AND n.status = 'scheduled'
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers hp ON hp.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND hp.id = $1)
     ORDER BY n.starts_at, d.starts_at, n.id, d.id"""
)

SKIP_EVENT_SQL = """INSERT INTO series_skips (offering_id, date, reason, detail)
         SELECT s.offering_id, (s.starts_at AT TIME ZONE $2)::date, 'event', $3 FROM sessions s WHERE s.id = $1
         ON CONFLICT (offering_id, date) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail"""

DELETE_UNBOOKED_SQL = "DELETE FROM sessions s WHERE s.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)"

LOCKED_SQL = """SELECT o.id FROM sessions n JOIN sessions o ON o.provider_id = n.provider_id AND o.id <> ALL($2) AND o.status = 'scheduled'
       AND o.starts_at < n.ends_at AND o.ends_at > n.starts_at AND ($3::text IS NULL OR NOT (o.offering_id = $3 AND o.detached))
     WHERE n.provider_id = $1 AND n.id = ANY($2) ORDER BY o.id FOR UPDATE OF o"""

CLASHES_SQL = (
    """SELECT o.id, oo.title, o.starts_at AS "startsAt", o.ends_at AS "endsAt", oo.timezone,
       (SELECT string_agg(b.player_name, ', ' ORDER BY b.created_at, b.id) FROM bookings b WHERE b.session_id = o.id AND b.status IN ('held','invited','confirmed','offered','attended','no_show')) AS names,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = o.id AND b.status NOT IN """
    + GONE_SQL
    + """) AS people,
       o.starts_at <= $2 AS started
     FROM sessions o JOIN offerings oo ON oo.id = o.offering_id WHERE o.id = ANY($1) ORDER BY o.starts_at, o.id"""
)

HOLIDAY_ROWS_SQL = """SELECT s.id, s.offering_id AS "offeringId", s.starts_at AS "startsAt", o.timezone,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) AS booked
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1) AND s.status = 'scheduled' ORDER BY s.starts_at, s.id"""

SKIP_HOLIDAY_SQL = """INSERT INTO series_skips (offering_id, date, reason, detail) VALUES ($1, $2, 'holiday', $3)
        ON CONFLICT (offering_id, date) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail"""
