from __future__ import annotations

from app.domains.bookings.repo.owed import CHARGE_AFTER_END_HOURS
from app.domains.payments.repo.direct import PAID_WITH_CLAIMED_METHOD

COMPLETE_SESSIONS = (
    "SELECT id, provider_id AS \"providerId\" FROM sessions WHERE status = 'scheduled' "
    f"AND ends_at < now() - make_interval(hours => {CHARGE_AFTER_END_HOURS}) "
    "ORDER BY ends_at, id LIMIT 200"
)

COMPLETE_CONFIRMED = "SELECT id FROM bookings WHERE session_id = $1 AND status = 'confirmed'"

COMPLETE_EXPIRE = (
    "UPDATE bookings SET status = 'expired', updated_at = now() WHERE session_id = $1 AND status IN ('held','offered','invited','requested','waitlisted')"
)

COMPLETE_SESSION = "UPDATE sessions SET status = 'completed', updated_at = now() WHERE id = $1"

ATTEND_REOPEN_DELETE = "DELETE FROM notifications WHERE dedupe_key LIKE $1 AND read_at IS NULL"

ATTEND_FINAL = "UPDATE bookings SET status = $2, payment_status = $3, attended_at = CASE WHEN $2 = 'attended' THEN now() END, updated_at = now() WHERE id = $1"


CLAIM_UPDATE = f"UPDATE bookings SET {PAID_WITH_CLAIMED_METHOD}, balance_due_cents = $2, paid_external_at = CASE WHEN $2::int > 0 THEN now() END WHERE id = $1"


ATTENDANCE_ROSTER = (
    'SELECT b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName", u.display_name AS "payerName",'
    ' b.status, b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.payment_status AS "paymentStatus",'
    ' b.price_cents AS "priceCents", b.balance_due_cents AS "balanceDueCents", b.sent_cents AS "sentCents",'
    ' b.sent_method AS "sentMethod", b.sent_at AS "sentAt", b.fee_share_cents AS "feeShareCents",'
    ' (SELECT COALESCE(b.no_show_fee_pct, pr.no_show_fee_pct) FROM providers pr WHERE pr.id = b.provider_id)::int AS "ruleNoShowFeePct",'
    ' CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE up.avatar_url END AS "photoUrl"'
    " FROM bookings b JOIN users u ON u.id = b.booked_by_user_id"
    " LEFT JOIN players p ON p.id = b.player_id LEFT JOIN users up ON up.id = p.user_id"
    " WHERE b.session_id = $1 AND b.provider_id = $2 AND b.status IN ('confirmed','attended','no_show')"
    " ORDER BY b.player_name, b.id"
)


ATTENDANCE_ROSTER_MANY = (
    'SELECT b.session_id AS "sessionId", b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName",'
    ' u.display_name AS "payerName",'
    ' b.status, b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.payment_status AS "paymentStatus",'
    ' b.price_cents AS "priceCents", b.balance_due_cents AS "balanceDueCents", b.sent_cents AS "sentCents",'
    ' b.sent_method AS "sentMethod", b.sent_at AS "sentAt",'
    ' (SELECT COALESCE(b.no_show_fee_pct, pr.no_show_fee_pct) FROM providers pr WHERE pr.id = b.provider_id)::int AS "ruleNoShowFeePct",'
    ' CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE up.avatar_url END AS "photoUrl"'
    " FROM bookings b JOIN users u ON u.id = b.booked_by_user_id"
    " LEFT JOIN players p ON p.id = b.player_id LEFT JOIN users up ON up.id = p.user_id"
    " WHERE b.session_id = ANY($1) AND b.provider_id = $2 AND b.status IN ('confirmed','attended','no_show')"
    " ORDER BY b.session_id, b.player_name, b.id"
)


BOOKING_CARD_MANY = """SELECT booking_id AS "bookingId", COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS "cardCents",
     COALESCE(sum(processing_fee_cents - fee_refund_requested_cents), 0)::int AS "cardFeeCents"
     FROM payments WHERE booking_id = ANY($1) AND status IN ('succeeded','partially_refunded') GROUP BY booking_id"""


DAY_ROSTER = (
    'SELECT r.id AS "registrationId", r.player_id AS "playerId", r.player_name AS "playerName",'
    ' r.status, r.payment_status AS "paymentStatus", a.status AS "mark",'
    ' CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE up.avatar_url END AS "photoUrl"'
    " FROM event_registrations r JOIN event_options o ON o.id = r.option_id"
    " LEFT JOIN players p ON p.id = r.player_id LEFT JOIN users up ON up.id = p.user_id"
    " LEFT JOIN event_attendance a ON a.registration_id = r.id AND a.event_day_id = $2"
    " WHERE r.event_id = $1 AND $2 = ANY(COALESCE(r.day_ids, o.day_ids)) AND r.status = 'confirmed'"
    " ORDER BY r.player_name, r.id"
)


BOOKING_PAYMENTS = (
    'SELECT id, purpose, status, amount_cents AS "amountCents", refunded_cents AS "refundedCents",'
    ' fee_refunded_cents AS "feeRefundedCents", refund_requested_cents AS "requestedCents",'
    ' fee_refund_requested_cents AS "feeRequestedCents", payment_intent_id AS "intent" FROM payments WHERE booking_id = $1 ORDER BY created_at, id'
)


FEE_PAYMENTS = "SELECT id, status, amount_cents AS amount FROM payments WHERE booking_id = $1 AND purpose = 'no_show_fee' ORDER BY created_at, id"


CANCEL_FEE_PAYMENTS = (
    "UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = $1 AND purpose = 'no_show_fee' AND status IN ('pending','failed')"
)


REFUND_INTENT_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"


BOOKING_REFUNDS_DUE = (
    'SELECT id, amount_cents AS "amountCents", method, reason, sent_at AS "sentAt", from_claim AS "fromClaim" FROM refunds_due'
    " WHERE booking_id = $1 ORDER BY created_at, id"
)


DELETE_REFUND_DUE = "DELETE FROM refunds_due WHERE id = $1 AND sent_at IS NULL"


CLAIM_CHECK_OPEN = (
    'SELECT id, kind, claim_cents AS "claimCents", method, claimed_at AS "claimedAt", answered_at AS "answeredAt"'
    " FROM claim_checks WHERE booking_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1"
)


DELETE_CLAIM_CHECK = "DELETE FROM claim_checks WHERE id = $1 AND answered_at IS NULL"


RESTORE_DUE = "UPDATE bookings SET payment_status = 'due', balance_due_cents = NULL, paid_external_at = NULL, updated_at = now() WHERE id = $1"


RESTORE_PARTIAL_DUE = "UPDATE bookings SET payment_status = 'due', balance_due_cents = $2, paid_external_at = NULL, updated_at = now() WHERE id = $1"


RECEIVED_OUTSIDE = (
    "SELECT COALESCE(sum(r.amount_cents), 0)::int AS cents FROM outside_receipts r"
    " WHERE r.booking_id = $1 AND r.amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id)"
)


RESTORE_REPORTED = (
    f"UPDATE bookings SET payment_status = 'due', balance_due_cents = NULLIF(price_cents - ({RECEIVED_OUTSIDE}), price_cents), paid_external_at = NULL,"
    " sent_method = $2, sent_at = $3, sent_cents = $4, sent_back_cents = 0, not_received_at = NULL, updated_at = now() WHERE id = $1"
)


CLEAR_BALANCE_ONLY = "UPDATE bookings SET balance_due_cents = NULL, updated_at = now() WHERE id = $1"


CARD_BACK_PENDING = (
    "SELECT COALESCE(sum(refund_requested_cents - refunded_cents), 0)::int AS cents,"
    " COALESCE(sum(fee_refund_requested_cents - fee_refunded_cents), 0)::int AS fee FROM payments WHERE booking_id = $1"
)


PAYER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"


PACKAGE_LEFT = "SELECT (credits_total - credits_used)::int AS left FROM package_purchases WHERE id = $1"


DELETE_UNREAD_REFUND_NOTICE = (
    "DELETE FROM notifications WHERE kind = 'payment.refund_directly' AND dedupe_key LIKE 'payment.refund_directly:%'"
    " AND position($1 in dedupe_key) > 0 AND read_at IS NULL"
)


NO_SHOW_STORED = 'SELECT payment_id AS "paymentId", cents, fee_cents AS "feeCents" FROM booking_no_show_refunds WHERE booking_id = $1'


NO_SHOW_TRACK = (
    "INSERT INTO booking_no_show_refunds (booking_id, payment_id, cents, fee_cents) VALUES ($1, $2, $3, $4)"
    " ON CONFLICT (booking_id, payment_id) DO UPDATE SET cents = booking_no_show_refunds.cents + $3,"
    " fee_cents = booking_no_show_refunds.fee_cents + $4"
)


NO_SHOW_CLEAR = "DELETE FROM booking_no_show_refunds WHERE booking_id = $1 AND payment_id = $2"


VOID_REFUND_PARTIAL = (
    "UPDATE payments SET refund_requested_cents = refund_requested_cents - $2,"
    " fee_refund_requested_cents = fee_refund_requested_cents - $3, updated_at = now() WHERE id = $1"
)
