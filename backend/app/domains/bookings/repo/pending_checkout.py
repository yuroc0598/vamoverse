from __future__ import annotations

REFUSE_WHILE_PENDING = (
    "SELECT 1 FROM payments "
    "WHERE status = 'pending' AND mode = 'checkout' AND purpose IN ('booking', 'late_cancel_fee', 'no_show_fee') "
    "AND (booking_id = ANY($1::text[]) OR ($2::text IS NOT NULL AND order_id = $2)) LIMIT 1"
)
