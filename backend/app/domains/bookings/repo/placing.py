from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS
from app.domains.bookings.repo.status import SEAT_SQL

EXISTING = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.player_id = $2 AND b.status = ANY($3)"

PENDING_CHECKOUT = "SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'"

INSERT_BOOKING = """INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, order_id, fee_share_cents, order_position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'requested', $8, $9, $10, $11)"""

WAITLIST_UPDATE = "UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp() WHERE id = $1"

WAITLIST_POS = """SELECT 1 + count(*)::int AS pos FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' AND b.id <> $2
         AND (b.waitlisted_at, b.created_at, b.id) < (SELECT waitlisted_at, created_at, id FROM bookings WHERE id = $2)"""

APPROVE_WAITLIST_UPDATE = "UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), updated_at = now() WHERE id = $1"


def accept_seat_count_sql() -> str:
    return f"SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.id <> $2 AND b.status IN {SEAT_SQL}"


ACCEPT_WAITLIST_UPDATE = """UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), offer_expires_at = NULL,
         payment_status = CASE WHEN $2 THEN 'refunded' WHEN payment_status IN ('due','charging') THEN 'none' ELSE payment_status END,
         updated_at = now() WHERE id = $1"""

ACCEPT_WAITLIST_POS = """SELECT 1 + count(*)::int AS pos FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' AND b.id <> $2
         AND (b.waitlisted_at, b.created_at, b.id) < (SELECT waitlisted_at, created_at, id FROM bookings WHERE id = $2)"""

ACCEPT_MOVE_ANSWERED = "UPDATE bookings SET move_answered_at = moved_at WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL"

CONFIRM_REPEAT_SIBLINGS = """SELECT b.id, b.status, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.booked_by_user_id = $1 AND b.offering_id = $2 AND b.id <> $3 AND b.created_at = (SELECT created_at FROM bookings WHERE id = $3) AND b.status NOT IN ('waitlisted', 'requested', 'offered') ORDER BY s.starts_at, s.id"""

CONFIRM_REPEAT_UPDATE = "UPDATE bookings SET status = 'confirmed', payment_status = 'due', hold_expires_at = NULL, updated_at = now() WHERE id = $1"


def other_open_sql() -> str:
    return "SELECT 1 FROM bookings WHERE session_id = $1 AND player_id = $2 AND id <> $3 AND status = ANY($4)"


ON_ORDER_LAPSED = "SELECT 1 FROM bookings WHERE session_id = $1 AND player_id = ANY($2) AND NOT (id = ANY($3)) AND status = ANY($4)"

ON_ORDER_EXPIRE_UPDATE = """UPDATE bookings SET status = CASE WHEN status IN ('held','offered','invited') THEN 'expired' ELSE status END,
         payment_status = CASE WHEN $2 THEN 'refunded' ELSE payment_status END, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
       WHERE id = ANY($1)"""

ON_ORDER_FEE_SHARE = "UPDATE bookings SET fee_share_cents = $2 WHERE id = $1"

SAVEPOINT_ACQUIRE = "SAVEPOINT accept_sibling"

SAVEPOINT_ROLLBACK = "ROLLBACK TO SAVEPOINT accept_sibling"

SAVEPOINT_RELEASE = "RELEASE SAVEPOINT accept_sibling"
