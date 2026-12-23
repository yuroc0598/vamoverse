from __future__ import annotations

ORDER_MEMBERS = "SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE"

MARK_SENT = 'UPDATE bookings SET sent_method = $2, sent_at = now(), sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"'

COACH_OF_BOOKING = """SELECT u.display_name AS name, o.title FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1"""

SESSION_OF_BOOKING = 'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1'
