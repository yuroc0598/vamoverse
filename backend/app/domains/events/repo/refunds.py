REFUNDABLE_PAYMENTS = (
    "SELECT id, amount_cents - refund_requested_cents AS refundable FROM payments\n"
    "     WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC, id DESC"
)

SETTLE_PRICE = "UPDATE event_registrations SET price_cents = $2, payment_status = $3, balance_due_cents = $4, paid_external_cents = paid_external_cents - $5, updated_at = now() WHERE id = $1"

MONEY_BACK_PAYER = "SELECT u.display_name AS name FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE r.id = $1"


def close_refund_update(clear_claim: str) -> str:
    return f"UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = $3,\n    hold_expires_at = NULL, offer_expires_at = NULL, {clear_claim}, updated_at = now() WHERE id = $1"
