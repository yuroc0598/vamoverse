from __future__ import annotations

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"


def booked_sessions_sql(open_sql: str) -> str:
    return (
        """SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """
        + open_sql
        + " AND ($2::boolean IS FALSE OR b.status <> 'invited')) ORDER BY s.starts_at"
    )


BOOKERS_SQL = """SELECT u.display_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.session_id = ANY($1) AND b.status IN """


def bookers_sql(open_sql: str) -> str:
    return BOOKERS_SQL + open_sql + " GROUP BY u.id, u.display_name ORDER BY min(s.starts_at), u.display_name"


SERIES_STUDENTS_SQL = """SELECT b.player_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.session_id = ANY($1) AND b.status IN """


def series_students_sql(open_sql: str) -> str:
    return SERIES_STUDENTS_SQL + open_sql + " GROUP BY b.player_name ORDER BY min(s.starts_at), b.player_name"


CANCEL_LEFTOVERS_SQL = """UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
     WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id AND b.status IN """


def cancel_leftovers_sql(open_sql: str) -> str:
    return CANCEL_LEFTOVERS_SQL + open_sql + ")"


def booked_rows_sql(money_row_sql: str, open_sql: str) -> str:
    return (
        "SELECT "
        + money_row_sql
        + """, b.status, b.id AS "bookingId", s.id AS "sessionId", s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND b.status IN """
        + open_sql
        + " ORDER BY s.starts_at, b.created_at, b.id"
    )


ARCHIVE_SQL = "UPDATE offerings SET status = 'archived', updated_at = now() WHERE id = $1"

PRUNE_EMPTY_SQL = """DELETE FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled'
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)"""

WITHDRAW_INVITES_SQL = "UPDATE bookings SET invite_withdrawn = true WHERE id = ANY($1)"

CANCEL_INVITES_SQL = "UPDATE bookings SET status = 'cancelled', invite_withdrawn = true, cancelled_at = now(), offer_expires_at = NULL, updated_at = now() WHERE id = ANY($1) AND status = 'invited'"

COACH_NAME_SQL = "SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1"
