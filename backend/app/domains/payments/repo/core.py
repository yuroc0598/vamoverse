PAYMENT_COLUMNS = (
    'p.id, p.provider_id AS "providerId", p.payer_user_id AS "payerUserId", p.purpose,\n'
    '  p.booking_id AS "bookingId", p.package_purchase_id AS "packagePurchaseId", p.registration_id AS "registrationId", p.amount_cents AS "amountCents",\n'
    '  p.processing_fee_cents AS "processingFeeCents", p.amount_cents + p.processing_fee_cents AS "totalCents",\n'
    '  p.platform_fee_cents AS "platformFeeCents", p.refund_requested_cents AS "refundRequestedCents",\n'
    '  p.refunded_cents AS "refundedCents", p.fee_refund_requested_cents AS "feeRefundRequestedCents", p.fee_refunded_cents AS "processingFeeRefundedCents", p.mode, p.payment_method_id AS "paymentMethodId", p.attempts, p.status,\n'
    '  p.checkout_url AS "checkoutUrl", p.checkout_session_id AS "checkoutSessionId", p.payment_intent_id AS "paymentIntentId", p.failure_message AS "failureMessage",\n'
    '  p.created_at AS "createdAt", p.quote_version AS "quoteVersion", p.quote_snapshot AS "quoteSnapshot",\n'
    '  p.quote_outcome AS "quoteOutcome"'
)

COACH_SHARE_SQL = (
    "refund_requested_cents - CASE WHEN amount_cents > 0 THEN round(platform_fee_cents::numeric * refund_requested_cents / amount_cents)::int ELSE 0 END"
)

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

GET_PAYMENT = f"SELECT {PAYMENT_COLUMNS} FROM payments p WHERE p.id = $1"

GET_PAYMENT_FOR_UPDATE = f"{GET_PAYMENT} FOR UPDATE"

PROVIDER_PLAN = """SELECT plan, plan_status AS "planStatus", stripe_account_id AS "accountId", charges_enabled AS "chargesEnabled", payouts_disconnected AS "payoutsDisconnected" FROM providers WHERE id = $1"""

INSERT_PAYMENT = """INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, package_purchase_id, amount_cents,
       platform_fee_cents, mode, payment_method_id, status, processor, idempotency_key, registration_id, processing_fee_cents, order_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11,$1,$12,$13,$14)"""

DEFAULT_METHOD = "SELECT id FROM payment_methods WHERE user_id = $1 AND is_default ORDER BY created_at DESC, id DESC LIMIT 1"

SAVE_CARD_CLEAR = "UPDATE payment_methods SET is_default = false WHERE user_id = $1"

CARD_DETACHED = "UPDATE payment_methods SET is_default = false WHERE id = $1"

SAVE_CARD_UPSERT = """INSERT INTO payment_methods (id, user_id, processor, is_default) VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET is_default = true"""

CUSTOMER_USER = """SELECT id, email, phone, display_name AS name, stripe_customer_id AS "customerId" FROM users WHERE id = $1"""

SET_CUSTOMER = "UPDATE users SET stripe_customer_id = $2 WHERE id = $1"

OPEN_GROUP = f"SELECT {PAYMENT_COLUMNS} FROM payments p WHERE p.id = ANY($1)"

OPEN_CHECKOUT_UPDATE = "UPDATE payments SET checkout_session_id = $2, checkout_url = $3, updated_at = now() WHERE id = $1"

OPEN_CHECKOUT_GROUP_UPDATE = "UPDATE payments SET checkout_lead_id = $1, checkout_url = $2, updated_at = now() WHERE id = ANY($3)"

QUOTE_STORE = "UPDATE payments SET quote_version = $2, quote_snapshot = $3, updated_at = now() WHERE id = ANY($1)"

QUOTE_OUTCOME = "UPDATE payments SET quote_outcome = $2, updated_at = now() WHERE id = ANY($1)"

QUOTE_RELEASE = "UPDATE payments SET status = 'canceled', quote_outcome = $2, updated_at = now() WHERE id = ANY($1)"

QUOTE_LEAD_ORDER = "SELECT order_id FROM payments WHERE id = $1"

QUOTE_ORDER_PAYMENT_IDS = """SELECT id FROM payments WHERE order_id = $1 AND mode = 'checkout'
       AND (status <> 'canceled' OR COALESCE(checkout_lead_id, id) = $2) ORDER BY created_at, id"""

CANCEL_OPEN = """WITH hit AS (
       UPDATE payments p SET status = 'canceled', updated_at = now()
       WHERE p.status = 'pending' AND p.mode = 'checkout'
         AND (p.__col__ = $1 OR p.order_id = (SELECT order_id FROM __table__ WHERE id = $1))
       RETURNING COALESCE(p.checkout_lead_id, p.id) AS lead)
     SELECT DISTINCT l.checkout_session_id AS id FROM hit JOIN payments l ON l.id = hit.lead WHERE l.checkout_session_id IS NOT NULL"""


def cancel_open_sql(column: str, table: str) -> str:
    return CANCEL_OPEN.replace("__col__", column).replace("__table__", table)


CANCEL_OPEN_ORDER = CANCEL_OPEN.replace(
    "(p.__col__ = $1 OR p.order_id = (SELECT order_id FROM __table__ WHERE id = $1))",
    "(p.order_id = $1 OR p.booking_id IN (SELECT id FROM bookings WHERE order_id = $1)"
    " OR p.registration_id IN (SELECT id FROM event_registrations WHERE order_id = $1))",
)


CLOSE_ORDER_BOOKING = "SELECT id FROM bookings WHERE order_id = $1 LIMIT 1"

CLOSE_ORDER_REGISTRATION = "SELECT id FROM event_registrations WHERE order_id = $1 LIMIT 1"

REQUEST_REFUND = """WITH old AS (SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE id = $1)
     UPDATE payments p SET refund_requested_cents = LEAST(p.amount_cents, p.refund_requested_cents + $2),
       fee_refund_requested_cents = CASE WHEN $3::boolean AND p.amount_cents > 0
         THEN CASE WHEN $4::int IS NOT NULL THEN p.fee_refund_requested_cents + LEAST(GREATEST($4::int, 0), p.processing_fee_cents - p.fee_refund_requested_cents)
         ELSE LEAST(p.processing_fee_cents, p.fee_refund_requested_cents + round(p.processing_fee_cents::numeric * LEAST($2, p.amount_cents) / p.amount_cents)::int) END
         ELSE p.fee_refund_requested_cents END,
       refund_day_id = COALESCE($5, p.refund_day_id),
       updated_at = now()
     FROM old WHERE p.id = $1
     RETURNING (p.refund_requested_cents - old.r + p.fee_refund_requested_cents - old.f)::int AS added"""

REFUND_ROW = f"""SELECT id, payment_intent_id AS intent, refund_requested_cents AS requested, refunded_cents AS refunded,
  fee_refund_requested_cents AS "feeRequested", fee_refunded_cents AS "feeRefunded", {COACH_SHARE_SQL} AS "coachShare", reversed_cents AS reversed FROM payments"""

REFUND_ROW_BY_ID = f"{REFUND_ROW} WHERE id = $1"

VOID_REFUND_SUBTRACT = """UPDATE payments SET refund_requested_cents = GREATEST(refunded_cents, refund_requested_cents - $2),
  fee_refund_requested_cents = GREATEST(fee_refunded_cents,
    fee_refund_requested_cents - round(processing_fee_cents::numeric * LEAST($2, amount_cents) / amount_cents)::int),
  updated_at = now() WHERE id = $1"""

REFUND_ROW_BY_INTENT = f"{REFUND_ROW} WHERE payment_intent_id = $1"

SETTLE_INTENT = "SELECT payment_intent_id AS intent FROM payments WHERE id = $1"

REVERSED_UPDATE = "UPDATE payments SET reversed_cents = GREATEST(reversed_cents, $2), updated_at = now() WHERE id = $1"

DUE_REFUNDS = f"""SELECT id FROM payments WHERE (refund_requested_cents > refunded_cents OR fee_refund_requested_cents > fee_refunded_cents OR {COACH_SHARE_SQL} > reversed_cents)
       AND status IN ('succeeded','partially_refunded','refunded')"""

DUE_REFUNDS_FILTERED = f"{DUE_REFUNDS} AND id = ANY($1) LIMIT 100"

DUE_REFUNDS_ALL = f"{DUE_REFUNDS} LIMIT 100"

RECORD_REFUND_ROW = """SELECT refunded_cents AS refunded, fee_refunded_cents AS "feeRefunded", amount_cents AS amount, processing_fee_cents AS "processingFee",
       platform_fee_cents AS fee, refund_day_id AS "refundDayId" FROM payments WHERE id = $1 FOR UPDATE"""

RECORD_REFUND_UPDATE = """UPDATE payments SET refunded_cents = $2, refund_requested_cents = GREATEST(refund_requested_cents, $2),
       fee_refunded_cents = $3, fee_refund_requested_cents = GREATEST(fee_refund_requested_cents, $3),
       status = CASE WHEN $2 >= amount_cents THEN 'refunded' ELSE 'partially_refunded' END, updated_at = now(), refund_day_id = NULL WHERE id = $1"""

REFUND_INSERT = "INSERT INTO payment_refunds (id, payment_id, amount_cents, platform_fee_refunded_cents, processing_fee_cents, source, day_id) VALUES ($1, $2, $3, $4, $5, $6, $7)"

LATE_CHARGE_UPDATE = """UPDATE payments SET status = 'succeeded', paid_at = COALESCE(paid_at, now()), payment_intent_id = COALESCE($2, payment_intent_id),
       refund_requested_cents = amount_cents,
       fee_refund_requested_cents = processing_fee_cents, failure_message = NULL, updated_at = now() WHERE id = $1 AND status = 'canceled' RETURNING id"""

LOCK_BOOKING_SESSION = "SELECT 1 FROM sessions WHERE id = (SELECT session_id FROM bookings WHERE id = $1) FOR UPDATE"

LOCK_BOOKING = "SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE"

LOCK_EVENT = "SELECT 1 FROM events WHERE id = (SELECT event_id FROM event_registrations WHERE id = $1) FOR UPDATE"

LOCK_REGISTRATION = "SELECT 1 FROM event_registrations WHERE id = $1 FOR UPDATE"

PENDING_OFF_SESSION = f"""SELECT {PAYMENT_COLUMNS}, pr.stripe_account_id AS "accountId" FROM payments p JOIN providers pr ON pr.id = p.provider_id
     WHERE p.mode = 'off_session' AND p.status = 'pending' AND p.attempts < $1
       AND pr.charges_enabled AND pr.stripe_account_id IS NOT NULL"""

PENDING_OFF_SESSION_FILTERED = f"{PENDING_OFF_SESSION} AND p.id = ANY($2) AND (p.charge_at IS NULL OR p.charge_at <= $3) AND NOT EXISTS (SELECT 1 FROM booking_payment_reviews r WHERE r.booking_id = p.booking_id AND r.status = 'pending') ORDER BY p.created_at, p.id LIMIT 100"

PENDING_OFF_SESSION_ALL = f"{PENDING_OFF_SESSION} AND (p.charge_at IS NULL OR p.charge_at <= $2) AND NOT EXISTS (SELECT 1 FROM booking_payment_reviews r WHERE r.booking_id = p.booking_id AND r.status = 'pending') ORDER BY p.created_at, p.id LIMIT 100"

UNCOLLECTIBLE_OFF_SESSION = f"""SELECT {PAYMENT_COLUMNS} FROM payments p JOIN providers pr ON pr.id = p.provider_id
     WHERE p.mode = 'off_session' AND p.status = 'pending'
       AND NOT (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND NOT pr.payouts_disconnected)
       AND NOT EXISTS (SELECT 1 FROM booking_payment_reviews r WHERE r.booking_id = p.booking_id AND r.status = 'pending')"""

UNCOLLECTIBLE_OFF_SESSION_FILTERED = (
    f"{UNCOLLECTIBLE_OFF_SESSION} AND p.id = ANY($1) AND (p.charge_at IS NULL OR p.charge_at <= $2) ORDER BY p.created_at, p.id LIMIT 100"
)

UNCOLLECTIBLE_OFF_SESSION_ALL = f"{UNCOLLECTIBLE_OFF_SESSION} AND (p.charge_at IS NULL OR p.charge_at <= $1) ORDER BY p.created_at, p.id LIMIT 100"

CLAIM_ATTEMPT = "UPDATE payments SET attempts = attempts + 1 WHERE id = $1 AND status = 'pending' AND attempts = $2 RETURNING id"

APPLY_OUTCOME_UPDATE = """UPDATE payments SET status = $2, paid_at = CASE WHEN $2 = 'succeeded' THEN now() END,
           payment_intent_id = COALESCE($3, payment_intent_id), failure_message = $4, updated_at = now()
         WHERE id = $1 AND status = 'pending' RETURNING id"""

MOVE_SCHEDULED_CHARGE = """UPDATE payments SET charge_at = $2, updated_at = now()
     WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session' AND status IN ('pending','failed') RETURNING id"""

DROP_SCHEDULED_CHARGE = """UPDATE payments SET status = 'canceled', updated_at = now()
     WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session' AND status IN ('pending','failed') RETURNING id"""
