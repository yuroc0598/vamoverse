from app.domains.payments.repo.claim_checks import report_sql

MARK_SENT = report_sql("event_registrations", "registration_id", "now()")

ORDER_REG_IDS = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id"

CLOCK_NOW = "SELECT clock_timestamp() AS at"

SET_SENT_AT = report_sql("event_registrations", "registration_id", "$4")

SENT_PAYER = "SELECT display_name AS name FROM users WHERE id = $1"

FREEZE_BILLED_DAYS = (
    "UPDATE event_registrations r SET billed_day_ids = (SELECT COALESCE(array_agg(d.id ORDER BY d.starts_at, d.id), '{}')"
    " FROM event_days d JOIN event_options o ON o.id = r.option_id"
    " WHERE d.id = ANY(COALESCE(r.day_ids, o.day_ids)) AND d.status = 'scheduled'),"
    " billed_late_day_ids = (SELECT COALESCE(array_agg(k.day_id ORDER BY k.day_id), '{}') FROM event_day_kept_fees k WHERE k.registration_id = r.id),"
    " billed_late_day_starts = (SELECT COALESCE(array_agg(d.starts_at ORDER BY k.day_id), '{}')"
    " FROM event_day_kept_fees k JOIN event_days d ON d.id = k.day_id WHERE k.registration_id = r.id),"
    " billed_day_starts = (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at, d.id), '{}')"
    " FROM event_days d JOIN event_options o ON o.id = r.option_id"
    " WHERE d.id = ANY(COALESCE(r.day_ids, o.day_ids)) AND d.status = 'scheduled')"
    " WHERE r.id = $1 AND r.billed_day_ids IS NULL"
)

DUES_BY_IDS = 'SELECT id, amount_cents AS "amountCents", reason, day_id AS "dayId" FROM refunds_due WHERE id = ANY($1) ORDER BY created_at'

BILL_ORDER = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'

BILL_SIBLINGS = (
    'SELECT id, player_name AS "playerName", day_ids AS "dayIds" FROM event_registrations WHERE order_id = $1'
    " AND payment_status IN ('due','failed') AND sent_at IS NULL ORDER BY order_position, created_at, id"
)
