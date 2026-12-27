from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL

COUNT_SEATS = (
    f"SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"
    " AND NOT (b.status = 'offered' AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at <= $2::timestamptz)"
)

SEAT_GENDERS = (
    f"SELECT p.gender FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"
    " AND NOT (b.status = 'offered' AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at <= $2::timestamptz)"
)

BOOKED_EXISTS = f"SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2 AND status IN {SEAT_SQL}"


WEEKLY_FLAG = "SELECT cardinality(repeat_weekdays) > 0 AS weekly FROM offerings WHERE id = $1"

REPEAT_IDS = (
    "SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id"
    " WHERE s.offering_id = $1 AND s.status = 'scheduled' AND (s.starts_at AT TIME ZONE o.timezone)::date >= ($2::timestamptz AT TIME ZONE o.timezone)::date"
    " AND s.starts_at > $4::timestamptz AND (s.starts_at AT TIME ZONE o.timezone)::date <= $3::date"
    " ORDER BY s.starts_at, s.created_at, s.id"
)

OPEN_INVITES = (
    'SELECT b.id, b.session_id AS "sessionId", b.player_id AS "playerId" FROM bookings b'
    " WHERE b.session_id = ANY($1::text[]) AND b.player_id = ANY($2::text[]) AND b.status = 'invited'"
)


PENDING_CARD_SETUP = (
    'SELECT p.id, p.booking_id AS "bookingId" FROM payments p'
    " JOIN bookings b ON b.id = p.booking_id JOIN sessions s ON s.id = b.session_id"
    " WHERE p.booking_id = ANY($1::text[]) AND p.status = 'pending' AND p.purpose = 'card_setup'"
    " ORDER BY s.starts_at, s.created_at, s.id"
)

ACCEPT_SERIES = "UPDATE payments SET accept_series = true WHERE id = $1"

CANCEL_EXTRA_PAYMENTS = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE id = ANY($1::text[])"
