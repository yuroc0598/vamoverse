SPOT_ANY_FOR_ORDER = "SELECT 1 FROM event_spot_fees WHERE registration_id IN (SELECT id FROM event_registrations WHERE order_id = $1) LIMIT 1"

SPOT_ANY_FOR_REG = "SELECT 1 FROM event_spot_fees WHERE registration_id = $1 LIMIT 1"

ORDER_UNPAID = "SELECT 1 FROM event_registrations WHERE order_id = $1 AND payment_status IN ('due','failed') LIMIT 1"

ORDER_SPOT_REGS = (
    'SELECT r.id, r.event_id AS "eventId", r.price_cents AS price, r.per_day_cents AS "perDay", r.day_ids AS "dayIds"'
    " FROM event_registrations r WHERE r.order_id = $1 AND r.status IN ('held','confirmed','offered')"
    " ORDER BY r.order_position, r.created_at, r.id"
)

EVENT_SCHEDULED_DAYS = "SELECT id, starts_at FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY COALESCE(moved_from_start, starts_at), id"

SPOT_INSERT = "INSERT INTO event_spot_fees (registration_id, day_id, fee_share_cents) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

REG_ORDER = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'

SPOT_DAY_SHARE = "SELECT fee_share_cents AS share FROM event_spot_fees WHERE registration_id = $1 AND day_id = $2"

WHOLE_FEE_LEFT = """SELECT GREATEST(0,
    (SELECT COALESCE(sum(p.processing_fee_cents - p.fee_refund_requested_cents), 0) FROM payments p
      WHERE p.registration_id = $1 AND p.status IN ('succeeded','partially_refunded'))
    - (SELECT COALESCE(sum(f.fee_share_cents), 0) FROM event_spot_fees f
      JOIN event_day_kept_fees k ON k.registration_id = f.registration_id AND k.day_id = f.day_id WHERE f.registration_id = $1))::int AS cents"""
