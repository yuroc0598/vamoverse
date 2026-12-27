from __future__ import annotations

PENDING_CHECKOUT = (
    "SELECT id, purpose FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at DESC, id DESC LIMIT 1"
)

PENDING_BALANCE = (
    "SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'"
    " AND purpose = $2 AND amount_cents = $3 ORDER BY created_at DESC, id DESC LIMIT 1"
)

REPEAT_HELD = (
    'SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id'
    " WHERE b.offering_id = $1 AND b.player_id IS NOT DISTINCT FROM $2"
    " AND b.status IN ('invited','confirmed') AND s.status = 'scheduled'"
    " AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, s.created_at, s.id"
)

LOCK_BOOKING = "SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE"
