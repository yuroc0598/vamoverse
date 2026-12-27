HELD_REG = (
    'SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.status, r.price_cents AS "priceCents", r.refund_full_days_before AS "fullDays", r.refund_late_pct AS "latePct",'
    ' r.paid_external_cents AS "paidExternal", r.sent_at AS "sentAt",'
    " COALESCE((SELECT sum(p.amount_cents - p.refund_requested_cents) FROM payments p"
    " WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded')), 0)::int AS paid,"
    ' COALESCE(r.day_ids, o.day_ids) AS "dayIds"'
    " FROM event_registrations r LEFT JOIN event_options o ON o.id = r.option_id WHERE r.id = $1"
)

EVENT_MODE = "SELECT pricing_mode AS mode, timezone FROM events WHERE id = $1"

OPTION_PRICE = (
    'SELECT price_cents AS price, early_price_cents AS "earlyPrice", early_until AS "earlyUntil", day_ids AS "dayIds" FROM event_options WHERE id = $1'
)

ALL_EVENT_DAYS = "SELECT id FROM event_days WHERE event_id = $1"

SCHEDULED_EVENT_DAYS = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled'"

HELD_UNPAID = (
    "SELECT r.id FROM event_registrations r WHERE r.event_id = $1 AND r.status = 'held'"
    " AND COALESCE((SELECT sum(p.amount_cents - p.refund_requested_cents) FROM payments p"
    " WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded')), 0) = 0"
    " AND COALESCE(r.paid_external_cents, 0) = 0 AND r.sent_at IS NULL"
)

REPRICE_ROW = "UPDATE event_registrations SET price_cents = $2, updated_at = now() WHERE id = $1"

REG_ORDER = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'

TERMS_SYNC = (
    "UPDATE event_registrations SET refund_full_days_before = $2, refund_late_pct = $3, updated_at = now()"
    " WHERE id = $1 AND status = 'held' AND COALESCE(paid_external_cents, 0) = 0 AND sent_at IS NULL"
)

EVENT_TERMS = 'SELECT refund_full_days_before AS "fullDays", late_refund_pct AS "latePct" FROM events WHERE id = $1'
