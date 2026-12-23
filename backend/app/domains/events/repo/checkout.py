REG_HOLD_OFFER = 'SELECT hold_expires_at AS "holdExpiresAt", offer_expires_at AS "offerExpiresAt" FROM event_registrations WHERE id = $1'

PENDING_CHECKOUT = "SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout' AND amount_cents = $2 ORDER BY created_at DESC, id DESC LIMIT 1"

LOCK_EVENT = "SELECT 1 FROM events WHERE id = $1 FOR UPDATE"

REG_ORDER_ID = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'

LOCK_ORDER_REGS = "SELECT 1 FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE"

LOCK_ONE_REG = "SELECT 1 FROM event_registrations WHERE id = $1 FOR UPDATE"

BALANCE_TAKES_CARDS = "SELECT pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS ok, 'card' = ANY(e.pay_methods) AS card FROM providers pr JOIN events e ON e.id = $2 WHERE pr.id = $1"

LOCK_ORDER_EVENTS = "SELECT 1 FROM events WHERE id IN (SELECT event_id FROM event_registrations WHERE order_id = $1) FOR UPDATE"

ORDER_REGS_LOCKED = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE"

ORDER_FEE_SHARES = "SELECT id, fee_share_cents AS fee FROM event_registrations WHERE id = ANY($1)"

ORDER_UNTIL = "SELECT COALESCE(hold_expires_at, offer_expires_at) AS until FROM event_registrations WHERE id = $1"

PROVIDER_CHARGES = "SELECT charges_enabled AND stripe_account_id IS NOT NULL AS ok FROM providers WHERE id = $1"

CANCEL_GROUP_CHECKOUTS = (
    "UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = ANY($1) AND status = 'pending' AND mode = 'checkout'"
)
