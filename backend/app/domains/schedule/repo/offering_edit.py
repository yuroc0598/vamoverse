from __future__ import annotations

CLOCK_SQL = "SELECT clock_timestamp() AS since"

WORST_CAPACITY_SQL = """SELECT count(*)::int AS n, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND b.status IN """


def worst_capacity_sql(open_sql: str) -> str:
    return WORST_CAPACITY_SQL + open_sql + " GROUP BY s.id ORDER BY n DESC, s.starts_at LIMIT 1"


def move_needed_sql(open_sql: str, from_start: bool) -> str:
    return (
        "SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND b.status IN "
        + open_sql
        + (" AND s.starts_at >= $3::timestamptz" if from_start else "")
    )


def lock_future_sql(from_start: bool) -> str:
    return (
        "SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz"
        + (" AND starts_at >= $3::timestamptz" if from_start else "")
        + " AND status = 'scheduled' FOR UPDATE"
    )


def touch_future_sql(from_start: bool) -> str:
    return (
        """UPDATE sessions SET capacity = $2, price_cents = $3, updated_at = now()
     WHERE offering_id = $1 AND starts_at > $4::timestamptz"""
        + (" AND starts_at >= $5::timestamptz" if from_start else "")
        + " AND status = 'scheduled' AND NOT detached"
    )


FREE_INVITES_SQL = """UPDATE bookings SET price_cents = 0, payment_status = 'none', pay_method = NULL, card_timing = NULL, updated_at = now()
     WHERE status = 'invited' AND price_cents > 0
       AND session_id IN (SELECT id FROM sessions WHERE offering_id = $1 AND price_cents = 0 AND starts_at > $2::timestamptz AND status = 'scheduled')
     RETURNING id"""


def future_sql(from_start: bool) -> str:
    return (
        'SELECT id, starts_at AS "startsAt", ends_at AS "endsAt" FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz'
        + (" AND starts_at >= $3::timestamptz" if from_start else "")
        + " AND status = 'scheduled' ORDER BY starts_at"
    )


TAKEN_SQL = "SELECT 1 FROM sessions WHERE offering_id = $1 AND starts_at = $2 AND id <> $3 AND status <> 'cancelled'"

OUT_OF_THE_WAY_SQL = """UPDATE sessions SET starts_at = starts_at + interval '36500 days', ends_at = ends_at + interval '36500 days'
     WHERE id = ANY($1)"""

UPDATE_MOVED_SQL = "UPDATE sessions SET starts_at = $2, ends_at = $3, detached = false, updated_at = now() WHERE id = $1"

OLD_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' ORDER BY starts_at"

FRESH_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' ORDER BY starts_at"

MOVED_SESSION_SQL = """SELECT s.id, s.offering_id AS "offeringId", o.title, u.display_name AS "providerName", o.timezone, s.starts_at AS "startsAt"
         FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
         WHERE s.id = $1"""

SESSION_BOOKINGS_SQL = """SELECT id, provider_id AS "providerId", player_id AS "playerId", player_name AS "playerName", booked_by_user_id AS "bookedByUserId"
           FROM bookings WHERE session_id = $1 AND status = ANY($2)"""

CUTOFF_IDS_SQL = (
    "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at > $3::timestamptz ORDER BY starts_at"
)

OFFERING_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1"

END_LAST_SQL = "SELECT max(starts_at) AS \"startsAt\" FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz"


def invite_students_sql(open_sql: str) -> str:
    return (
        """SELECT DISTINCT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.offering_id = $1 AND b.player_id IS NOT NULL AND b.status IN """
        + open_sql
        + " AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'"
    )


DETACH_KEPT_SQL = """UPDATE sessions SET detached = true WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled'
         AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id AND b.status IN """


def detach_kept_sql(open_sql: str) -> str:
    return DETACH_KEPT_SQL + open_sql + ") RETURNING id"


PRUNE_DETACHED_SQL = """DELETE FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' AND NOT detached
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)"""

FRESH_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' AND NOT detached ORDER BY starts_at"

DATES_SQL = """SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.original_starts_at AS "originalStartsAt", s.detached,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """


def dates_sql(open_sql: str) -> str:
    return (
        DATES_SQL
        + open_sql
        + ") AS booked FROM sessions s WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled' ORDER BY s.starts_at"
    )


SESSION_OF_SQL = 'SELECT id AS "bookingId", session_id AS "sessionId" FROM bookings WHERE session_id = ANY($1)'

DROP_UNBOOKED_SQL = "DELETE FROM sessions WHERE id = ANY($1) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)"

PLACE_DATE_SQL = "UPDATE sessions SET starts_at = $2, ends_at = $3, original_starts_at = $4, detached = $5, updated_at = now() WHERE id = $1"

IDLE_SQL = """SELECT s.id, EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) AS "hadBookings" FROM sessions s
     WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """


def idle_sql(open_sql: str) -> str:
    return IDLE_SQL + open_sql + ") ORDER BY s.starts_at"


FIRST_BOOKED_SESSION_SQL = """SELECT s.id, s.starts_at AS "startsAt" FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """


def first_booked_session_sql(open_sql: str) -> str:
    return FIRST_BOOKED_SESSION_SQL + open_sql + ") ORDER BY s.starts_at LIMIT 1"


COURT_NAME_SQL = "SELECT name FROM courts WHERE id = $1"

COURT_OF_SQL = "SELECT name FROM courts WHERE id = $1 AND provider_id = $2"

COACH_NAME_SQL = "SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"

BOOKED_IDS_SQL = """SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """


def booked_ids_sql(open_sql: str) -> str:
    return BOOKED_IDS_SQL + open_sql + ") ORDER BY s.starts_at"


METHOD_ROWS_SQL = """SELECT DISTINCT ON (b.booked_by_user_id) b.booked_by_user_id AS "userId", b.id AS "bookingId", u.display_name AS coach
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.offering_id = $1 AND b.pay_method = ANY($2) AND b.payment_status IN ('due','failed') AND b.sent_at IS NULL
       AND b.status IN ('confirmed','invited','attended','late_cancelled','no_show')
     ORDER BY b.booked_by_user_id, s.starts_at"""

SINCE_NOTICES_SQL = """SELECT id, user_id AS "userId", title, body, dedupe_key AS dedupe FROM notifications
     WHERE created_at >= $3 AND (dedupe_key LIKE $1 OR dedupe_key LIKE $2)"""

SET_NOTICE_BODY_SQL = "UPDATE notifications SET body = $2 WHERE id = $1"

DELETE_NOTICES_SQL = "DELETE FROM notifications WHERE id = ANY($1)"

ADD_DATE_TAKEN_SQL = "SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND (starts_at AT TIME ZONE $2)::date = $3::date"

INSERT_ONE_SESSION_SQL = "INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents) VALUES ($1, $2, $3, $4, $5, $6, $7)"

DELETE_SKIP_SQL = "DELETE FROM series_skips WHERE offering_id = $1 AND date = $2"
