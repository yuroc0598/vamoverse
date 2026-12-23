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

ATTEND_CLAIMED_SELECT = """SELECT EXISTS (SELECT 1 FROM refunds_due d WHERE d.booking_id = $1 AND d.from_claim AND d.sent_at IS NOT NULL) AS "sentBack"
       FROM outside_receipts r WHERE r.booking_id = $1 AND r.claim_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id) LIMIT 1"""

ATTEND_DELETE_REFUNDS = "DELETE FROM refunds_due WHERE booking_id = $1 AND from_claim AND sent_at IS NULL"

ATTEND_DELETE_NOTIFS = (
    "DELETE FROM notifications WHERE kind = 'payment.refund_directly' AND dedupe_key LIKE 'payment.refund_directly:%' AND position($1 in dedupe_key) > 0"
)

ATTEND_SET_EXTERNAL = "UPDATE bookings SET balance_due_cents = NULL, paid_external_at = now() WHERE id = $1"

ATTEND_SET_DUE = "UPDATE bookings SET balance_due_cents = NULL, paid_external_at = NULL WHERE id = $1"

ATTEND_FINAL = "UPDATE bookings SET status = $2, payment_status = $3, attended_at = CASE WHEN $2 = 'attended' THEN now() END, updated_at = now() WHERE id = $1"


CLAIM_UPDATE = f"UPDATE bookings SET {PAID_WITH_CLAIMED_METHOD}, balance_due_cents = $2, paid_external_at = CASE WHEN $2::int > 0 THEN now() END WHERE id = $1"
