from app.domains.payments.repo.core import PAYMENT_COLUMNS

STALE_CHECKOUTS = """SELECT lead.id AS "leadId", lead.checkout_session_id AS "sessionId"
     FROM payments p JOIN payments lead ON lead.id = COALESCE(p.checkout_lead_id, p.id)
     WHERE p.status = 'pending' AND p.mode = 'checkout' AND p.purpose IN ('booking', 'late_cancel_fee', 'no_show_fee')
       AND p.created_at < now() - make_interval(hours => $1) AND lead.checkout_session_id IS NOT NULL
     GROUP BY lead.id, lead.checkout_session_id
     ORDER BY hashtext(lead.id || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24')), lead.id
     LIMIT $2"""

SETTLE_GROUP = "SELECT id FROM payments WHERE checkout_lead_id = $1"

BLOCK_BOOKING_STATUS = "SELECT status FROM bookings WHERE id = $1"

BLOCK_REGISTRATION_STATUS = "SELECT status FROM event_registrations WHERE id = $1"

BLOCK_PURCHASE_STATUS = "SELECT status FROM package_purchases WHERE id = $1"

SETTLE_TARGET = """SELECT b.session_id AS "sessionId", r.event_id AS "eventId" FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id WHERE p.id = $1"""

LOCK_EVENT_ROW = "SELECT 1 FROM events WHERE id = $1 FOR UPDATE"

SETTLE_INTENT_SAVE = "UPDATE payments SET payment_intent_id = COALESCE(payment_intent_id, $2), updated_at = now() WHERE id = $1"

SETTLE_SUCCEEDED = (
    "UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = COALESCE($2, payment_intent_id), updated_at = now() WHERE id = $1"
)

EXPIRE_PAYMENTS = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE (id = $1 OR checkout_lead_id = $1) AND status = 'pending'"


ORDER_FIRST_SESSION = "SELECT session_id AS id FROM bookings WHERE id = $1"

ORDER_EVENT_LOCK = "SELECT 1 FROM events WHERE id = (SELECT event_id FROM event_registrations WHERE id = $1) FOR UPDATE"

ORDER_MARK_SUCCEEDED = (
    "UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = COALESCE($2, payment_intent_id), updated_at = now() WHERE id = ANY($1)"
)

RECONCILE_SUCCEEDED = (
    "UPDATE payments SET status = 'succeeded', paid_at = now(), payment_intent_id = $2, failure_message = NULL, updated_at = now() WHERE id = $1"
)

CLEAR_BOOKING_REFUNDED = "UPDATE bookings SET payment_status = 'refunded', __clear__, updated_at = now() WHERE id = $1 AND payment_status <> 'refunded'"


def clear_booking_refunded_sql(clear_claim: str) -> str:
    return CLEAR_BOOKING_REFUNDED.replace("__clear__", clear_claim)


CLEAR_BOOKING_DISPUTED = (
    "UPDATE bookings b SET payment_status = 'disputed', __clear__, updated_at = now() FROM payments p WHERE p.payment_intent_id = $1 AND b.id = p.booking_id"
)


def clear_booking_disputed_sql(clear_claim: str) -> str:
    return CLEAR_BOOKING_DISPUTED.replace("__clear__", clear_claim)


DISPUTED_PAYMENTS = """UPDATE payments p SET status = 'disputed', disputed_at = COALESCE(p.disputed_at, now()), updated_at = now() FROM providers pr
     WHERE p.payment_intent_id = $1 AND pr.id = p.provider_id RETURNING pr.user_id AS "providerUserId", p.amount_cents AS amount"""

APPLY_ACCOUNT_STATUS = (
    "UPDATE providers SET charges_enabled = $2, payouts_enabled = $3, updated_at = now() WHERE stripe_account_id = $1 AND payouts_disconnected = false"
)

APPLY_SUBSCRIPTION = """UPDATE providers SET plan = CASE WHEN $3 = 'canceled' THEN 'free' ELSE 'pro' END, plan_status = $3,
       stripe_subscription_id = $2, plan_period_end = $4, updated_at = now() WHERE id = $1"""

PROCESSED_INSERT = "INSERT INTO processed_events (id, source) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id"

PROVIDER_ACCOUNT = 'SELECT stripe_account_id AS "accountId" FROM providers WHERE id = $1'

ORDER_PAYMENTS = f"""SELECT {PAYMENT_COLUMNS} FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
     WHERE p.id = ANY($1) ORDER BY COALESCE(b.order_position, r.order_position), p.id FOR UPDATE OF p"""

REFUNDED_LIST = f"SELECT {PAYMENT_COLUMNS} FROM payments p WHERE p.payment_intent_id = $1 ORDER BY p.created_at, p.id"

CHECKOUT_GROUP = """
SELECT COALESCE(sum(p.amount_cents), 0)::int AS amount, COALESCE(sum(p.processing_fee_cents), 0)::int AS fee,
  array_remove(array_agg(DISTINCT COALESCE(b.player_name, r.player_name)), NULL) AS names
FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
WHERE p.id = $1 OR p.checkout_lead_id = $1"""
