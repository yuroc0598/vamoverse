from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL


def order_booking_ids() -> str:
    return "SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id"


SPOTS_LEFT = f"SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"


PENDING_ORDER_PAYMENTS = "SELECT id FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at, id"

CANCEL_PENDING_BOOKING_CHECKOUTS = (
    "UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = ANY($1) AND status = 'pending' AND mode = 'checkout'"
)

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

LOCK_BOOKING_ROW = "SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE"

PAYER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

CLOCK_NOW = "SELECT clock_timestamp() AS at"

MARK_SENT = "UPDATE bookings SET sent_method = $2, sent_at = $4, sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1"
