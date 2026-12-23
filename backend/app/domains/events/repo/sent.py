MARK_SENT = 'UPDATE event_registrations SET sent_method = $2, sent_at = now(), sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"'

ORDER_REG_IDS = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id"

CLOCK_NOW = "SELECT clock_timestamp() AS at"

SET_SENT_AT = "UPDATE event_registrations SET sent_method = $2, sent_at = $4, sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1"

SENT_PAYER = "SELECT display_name AS name FROM users WHERE id = $1"
