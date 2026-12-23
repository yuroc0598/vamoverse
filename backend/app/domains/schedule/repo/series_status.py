from __future__ import annotations

STUDENT_COUNTS_SQL = """SELECT s.offering_id AS "offeringId", b.player_name AS name, count(*)::int AS total,
       count(*) FILTER (WHERE b.status IN ('confirmed','attended'))::int AS confirmed, bool_or(o.repeat_weekdays IS NOT NULL) AS repeating
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE s.offering_id = ANY($1) AND o.visibility = 'invite' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND b.status IN ('held','invited','confirmed','offered')
     GROUP BY s.offering_id, b.player_name ORDER BY s.offering_id, min(b.created_at), min(b.id)"""


def invited_names_sql(by_session: bool) -> str:
    return (
        """SELECT u.display_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND """
        + ("s.id = $1" if by_session else "s.offering_id = $1")
        + " GROUP BY u.id, u.display_name ORDER BY min(b.created_at)"
    )


SESSION_WHO_SQL = """SELECT b.session_id AS "sessionId", string_agg(b.player_name || CASE WHEN b.status = 'invited' THEN ' · ' || $2 ELSE '' END, ', ' ORDER BY b.created_at, b.id) AS text
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND o.visibility = 'invite' AND b.status IN ('held','invited','confirmed','offered','attended') GROUP BY b.session_id"""

GONE_NAMES_SQL = """SELECT b.session_id AS "sessionId", string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ' ORDER BY split_part(b.player_name, ' ', 1)) AS names
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND o.visibility = 'invite' AND s.status = 'scheduled' AND b.status IN ('cancelled','late_cancelled','declined') GROUP BY b.session_id"""


def empty_invite_sql(open_sql: str) -> str:
    return (
        """SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.offering_id = $1 AND o.visibility = 'invite' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """
        + open_sql
        + ")"
    )
