from app.domains.events.repo.coverage import LET_IN_LATE_SQL
from app.domains.events.repo.events import REG_OPEN_SQL

EXISTING_REG = (
    'SELECT r.id, r.status, r.booked_by_user_id AS "bookedBy", r.offer_expires_at AS "offerExpiresAt", r.waitlisted_at AS "waitedSince", '
    f'{LET_IN_LATE_SQL} AS "letInLate" FROM event_registrations r WHERE r.option_id = $1 AND r.player_id = $2 AND r.status IN {REG_OPEN_SQL}'
)

PENDING_PAYMENT = "SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'"

CLAIM_OFFER = 'SELECT offer_expires_at AS "offer", waitlisted_at AS "waitedSince" FROM event_registrations WHERE id = $1'

CLAIM_UPDATE = (
    "UPDATE event_registrations SET status = $2, pay_method = $3, price_cents = $4, payment_status = $5,\n"
    "         hold_expires_at = $6, waitlisted_at = $7, photo_consent = $8, waiver_id = $9, waiver_signature_name = $10,\n"
    "         waiver_agreed_by_user_id = $11, waiver_agreed_at = $12, waiver_ip = $13, offer_expires_at = NULL,\n"
    "         refund_full_days_before = $14, refund_late_pct = $15, refund_first_day_id = $16, per_day_cents = $17, day_ids = $18::text[],\n"
    "         order_id = $19, fee_share_cents = $20, order_position = $21, owed_since = CASE WHEN $2 = 'confirmed' THEN now() END, updated_at = now()\n"
    "       WHERE id = $1 AND status = 'invited' RETURNING id"
)

CLAIM_TIMED_UPDATE = (
    "UPDATE event_registrations SET status = $2, pay_method = $3, price_cents = $4, payment_status = $5,\n"
    "         hold_expires_at = $6, waitlisted_at = $7, photo_consent = $8, waiver_id = $9, waiver_signature_name = $10,\n"
    "         waiver_agreed_by_user_id = $11, waiver_agreed_at = $12, waiver_ip = $13,\n"
    "         refund_full_days_before = $14, refund_late_pct = $15, refund_first_day_id = $16, per_day_cents = $17, day_ids = $18::text[],\n"
    "         order_id = $19, fee_share_cents = $20, order_position = $21, owed_since = CASE WHEN $2 = 'confirmed' THEN now() END, updated_at = now()\n"
    "       WHERE id = $1 AND status = 'invited' AND offer_expires_at > $22::timestamptz RETURNING id"
)

REGISTER_INSERT = (
    "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,\n"
    "       payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,\n"
    "       looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position,\n"
    "       refund_full_days_before, refund_late_pct, refund_first_day_id, per_day_cents, day_ids)\n"
    "     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)"
)

ORDER_EXISTING_REGS = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id"

ORDER_PENDING = "SELECT id FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at, id"

TELL_PAYER = "SELECT display_name AS name FROM users WHERE id = $1"

TELL_ORDER = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'
