from __future__ import annotations

FIRST_START_SQL = 'SELECT min(starts_at) AS "startsAt" FROM sessions WHERE id = ANY($1)'

NOTIFY_BOOKERS_SQL = """SELECT DISTINCT ON (b.booked_by_user_id) b.booked_by_user_id AS "userId", b.id AS "bookingId", (p.user_id = b.booked_by_user_id) AS you, b.player_name AS name,
       EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = ANY($1) AND x.booked_by_user_id = b.booked_by_user_id AND x.status = 'invited') AS pending,
       (SELECT count(*)::int FROM bookings x WHERE x.session_id = ANY($1) AND x.booked_by_user_id = b.booked_by_user_id AND x.status IN """


def notify_bookers_sql(open_sql: str) -> str:
    return (
        NOTIFY_BOOKERS_SQL
        + open_sql
        + """) AS count
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1) AND b.status IN """
        + open_sql
        + " ORDER BY b.booked_by_user_id, s.starts_at, b.id"
    )


def families_sql(open_sql: str) -> str:
    return (
        """SELECT b.booked_by_user_id AS "userId", b.id AS "bookingId", (p.user_id = b.booked_by_user_id) AS you, b.player_name AS name, u.display_name AS "providerName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.session_id = ANY($1) AND b.status IN """
        + open_sql
        + " ORDER BY s.starts_at, b.id"
    )


CARD_BACK_SQL = "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS cents FROM payments WHERE booking_id = ANY($1)"

OUTSIDE_BACK_SQL = "SELECT COALESCE(sum(amount_cents), 0)::int AS cents, min(method) AS method FROM refunds_due WHERE booking_id = ANY($1) AND sent_at IS NULL"

NAMES_SQL = "SELECT display_name AS name FROM users WHERE id = ANY($1) ORDER BY display_name, id"

DELETE_NOTICE_SQL = "DELETE FROM notifications WHERE dedupe_key = $1"
