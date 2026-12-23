from __future__ import annotations

SAME_BATCH = """b.booked_by_user_id = lead.booked_by_user_id AND b.offering_id = lead.offering_id
  AND b.created_at = lead.created_at AND b.order_id IS NULL AND b.card_timing = 'day_before' AND b.pay_method = 'card'"""


def bookings_sql() -> str:
    return (
        'SELECT b.id, b.session_id AS "sessionId", b.status, s.starts_at AS "startsAt", b.price_cents AS "priceCents" '
        f"FROM bookings lead JOIN bookings b ON {SAME_BATCH} JOIN sessions s ON s.id = b.session_id "
        "WHERE lead.id = $1 ORDER BY s.starts_at, b.id"
    )


def checkout_sql() -> str:
    return (
        'SELECT p.id, b.id AS "bookingId" FROM bookings lead JOIN bookings b ON '
        f"{SAME_BATCH} JOIN payments p ON p.booking_id = b.id JOIN sessions s ON s.id = b.session_id "
        "WHERE lead.id = $1 AND b.status = 'held' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND p.accept_series AND p.mode = 'checkout' "
        "AND p.purpose = 'card_setup' AND p.status = 'pending' ORDER BY p.created_at, p.id LIMIT 1"
    )
