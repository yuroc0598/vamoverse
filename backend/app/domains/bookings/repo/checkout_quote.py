from __future__ import annotations

ORDER_BOOKING_IDS = "SELECT id FROM bookings WHERE order_id = $1 ORDER BY created_at, id"
