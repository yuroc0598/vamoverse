from __future__ import annotations

from app.domains.payments.repo.direct import CLEAR_CLAIM

CANCEL_PENDING_CHARGES = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND mode = 'off_session' AND purpose = 'booking' AND status IN ('pending','failed')"

DAY_BEFORE_DUE = """SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.status = 'confirmed' AND b.payment_status = 'due' AND b.card_timing = 'day_before' AND b.sent_at IS NULL AND s.status = 'scheduled'
       AND s.starts_at < $2::timestamptz + (SELECT make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours)) FROM providers pr WHERE pr.id = b.provider_id) AND s.ends_at > $2::timestamptz AND ($1::text[] IS NULL OR b.id = ANY($1))
       AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.purpose = 'booking' AND p.status IN ('pending','succeeded','partially_refunded','refunded'))
     ORDER BY s.starts_at, s.id LIMIT 200"""

REFUNDABLE = """SELECT id, amount_cents - refund_requested_cents AS refundable FROM payments
     WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC, id"""

SET_BALANCE_DUE = "UPDATE bookings SET balance_due_cents = $2 WHERE id = $1"

SET_BALANCE_DUE_ZERO = "UPDATE bookings SET balance_due_cents = 0 WHERE id = $1"

SET_CHARGE_FAILED = "UPDATE bookings SET charge_failed_at = now() WHERE id = $1"

QUEUE_OPEN = (
    "SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND status IN ('pending','succeeded','partially_refunded','refunded') FOR UPDATE"
)

QUEUE_SENT = "SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NOT NULL"

QUEUE_SET_STATUS = "UPDATE bookings SET payment_status = $2, updated_at = now() WHERE id = $1"

WAIVE_PAYMENTS = """UPDATE payments SET status = 'canceled', updated_at = now()
     WHERE booking_id = $1 AND purpose IN ('late_cancel_fee','no_show_fee') AND status IN ('pending','failed')"""

MARK_EXTERN_OWED = (
    'SELECT COALESCE(balance_due_cents, price_cents) AS cents, COALESCE(sent_method, pay_method) AS method, sent_at AS "claimAt" FROM bookings WHERE id = $1'
)

MARK_EXTERN_METHOD = "UPDATE bookings SET pay_method = $2, card_timing = NULL WHERE id = $1"

UNMARK_SELECT = 'SELECT mark_paid_undo AS undo, paid_external_at AS "paidExternalAt", sent_at AS "sentAt" FROM bookings WHERE id = $1'

UNMARK_RESTORE = """UPDATE bookings SET payment_status = $2, pay_method = $3, sent_method = $4, sent_at = $5, sent_cents = $6, sent_back_cents = $7, not_received_at = $8, balance_due_cents = $9,
       card_timing = $10, paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1"""

CHANGE_METHOD_UPDATE = "UPDATE bookings SET pay_method = $2, card_timing = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1"

NOT_PAID_UPDATE = "UPDATE bookings SET payment_status = 'due', paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1"

BALANCE_OWED = "SELECT COALESCE(balance_due_cents, price_cents) AS cents FROM bookings WHERE id = $1"

BALANCE_CANCEL_OTHERS = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND id <> $2 AND status IN ('pending','failed')"

BALANCE_PAID = "UPDATE bookings SET payment_status = 'paid', balance_due_cents = NULL, updated_at = now() WHERE id = $1"

CHARGE_RESULT_UPDATE = (
    "UPDATE bookings SET payment_status = $2, balance_due_cents = CASE WHEN $2 = 'paid' THEN NULL ELSE balance_due_cents END, "
    "charge_failed_at = CASE WHEN $2 = 'failed' THEN now() ELSE charge_failed_at END, updated_at = now() WHERE id = $1"
)

CHARGE_RESULT_CANCEL = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND status IN ('pending','failed')"

CHANGE_BOOKING_UPDATE = "UPDATE bookings SET pay_method = $2, card_timing = NULL, payment_status = CASE WHEN payment_status = 'failed' THEN 'due' ELSE payment_status END, updated_at = now() WHERE id = $1"


WAIVE_BOOKING = f"UPDATE bookings SET payment_status = 'waived', balance_due_cents = NULL, {CLEAR_CLAIM}, updated_at = now() WHERE id = $1"
