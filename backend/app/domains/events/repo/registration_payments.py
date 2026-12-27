from app.domains.payments.repo.receipts import SNAPSHOT_COLUMNS

ON_PAID_CANCEL_OTHERS = "UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = $1 AND id <> $2 AND status IN ('pending','failed')"

ON_PAID_CONFIRM = "UPDATE event_registrations SET status = 'confirmed', payment_status = $2, balance_due_cents = $3, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"

EXPIRE_LAPSED = "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
BACK_TO_WAITLIST = "UPDATE event_registrations SET status = 'waitlisted', hold_expires_at = NULL, offer_expires_at = NULL, admitted_at = NULL, updated_at = now() WHERE id = $1"
RESTORE_INVITE = (
    "UPDATE event_registrations SET status = 'invited', pay_method = NULL, payment_status = 'none', hold_expires_at = NULL,"
    " photo_consent = false, waiver_id = NULL, waiver_signature_name = NULL, waiver_agreed_by_user_id = NULL, waiver_agreed_at = NULL, waiver_ip = NULL,"
    " order_id = NULL, fee_share_cents = NULL, order_position = NULL, invite_end_reason = NULL, updated_at = now() WHERE id = $1"
)

ON_PAID_FEE = "UPDATE event_registrations SET payment_status = $2, updated_at = now() WHERE id = $1"

SETTLE_SNAPSHOT = f'SELECT {SNAPSHOT_COLUMNS}, paid_external_cents AS "paidExternalCents" FROM event_registrations WHERE id = $1'

SETTLE_CLAIM_AT = "SELECT sent_at AS at, COALESCE(sent_method, pay_method) AS method FROM event_registrations WHERE id = $1"

SETTLE_PAYER = "SELECT display_name AS name FROM users WHERE id = (SELECT booked_by_user_id FROM event_registrations WHERE id = $1)"


def settle_update(paid_with_claimed_method: str, clear_claim: str) -> str:
    return (
        "UPDATE event_registrations SET payment_status = $2, paid_external_at = CASE WHEN $2 = 'paid_external' THEN now() END,\n"
        "      paid_external_cents = paid_external_cents + CASE WHEN $2 = 'paid_external' THEN $3::int ELSE 0 END, balance_due_cents = NULL,"
        f" {paid_with_claimed_method}, {clear_claim}, mark_paid_undo = $4, updated_at = now() WHERE id = $1"
    )


SETTLE_WAIVE_UPDATE = "UPDATE event_registrations SET payment_status = $2, paid_external_at = CASE WHEN $2 = 'paid_external' THEN now() END,\n      paid_external_cents = paid_external_cents + CASE WHEN $2 = 'paid_external' THEN $3::int ELSE 0 END, balance_due_cents = NULL, {clear_claim}, mark_paid_undo = $4, updated_at = now() WHERE id = $1"


def settle_waive_update(clear_claim: str) -> str:
    return SETTLE_WAIVE_UPDATE.format(clear_claim=clear_claim)


SETTLE_METHOD_UPDATE = "UPDATE event_registrations SET pay_method = $2 WHERE id = $1"

SETTLE_COACH = (
    "SELECT e.title, u.display_name AS coach FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id WHERE e.id = $1"
)

UNSETTLE_GET = 'SELECT mark_paid_undo AS undo, paid_external_at AS "paidExternalAt" FROM event_registrations WHERE id = $1'

UNSETTLE_UPDATE = "UPDATE event_registrations SET payment_status = $2, pay_method = $3, sent_method = $4, sent_at = $5, sent_cents = $6, sent_back_cents = $7, not_received_at = $8, balance_due_cents = $9,\n       paid_external_cents = $10, paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1"

UNSETTLE_CLEAR_BILLED = (
    "UPDATE event_registrations SET billed_day_ids = NULL, billed_late_day_ids = NULL, billed_day_starts = NULL, billed_late_day_starts = NULL WHERE id = $1"
)

CHANGE_METHOD_UPDATE = "UPDATE event_registrations SET pay_method = $2, mark_paid_undo = NULL, updated_at = now() WHERE id = $1"

NOT_PAID_UPDATE = "UPDATE event_registrations SET payment_status = 'due', paid_external_at = NULL, paid_external_cents = GREATEST(0, paid_external_cents - $2), mark_paid_undo = NULL, updated_at = now() WHERE id = $1"

ORDER_FEE_SHARE = "UPDATE event_registrations SET fee_share_cents = $2 WHERE id = $1"

ORDER_EXPIRE = "UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = ANY($1)"
