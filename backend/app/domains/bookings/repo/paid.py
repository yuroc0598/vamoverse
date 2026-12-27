from __future__ import annotations

from app.domains.payments.repo.direct import CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD
from app.domains.payments.repo.receipts import SNAPSHOT_COLUMNS

MARK_EXTERN_OWED = (
    'SELECT COALESCE(balance_due_cents, price_cents) AS cents, COALESCE(sent_method, pay_method) AS method, sent_at AS "claimAt",'
    ' sent_cents AS "sentCents", sent_back_cents AS "sentBackCents", sent_method AS "sentMethod" FROM bookings WHERE id = $1'
)

MARK_EXTERN_METHOD = "UPDATE bookings SET pay_method = $2, card_timing = NULL WHERE id = $1"

MARK_EXTERN_STATE = 'SELECT payment_status AS "paymentStatus", balance_due_cents AS "balanceDueCents" FROM bookings WHERE id = $1'

MARK_EXTERN_RECEIVED = (
    "SELECT COALESCE(sum(r.amount_cents), 0)::int AS cents FROM outside_receipts r"
    " WHERE r.booking_id = $1 AND r.amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id)"
)

MARK_EXTERN_PAYER = "SELECT display_name AS name FROM users WHERE id = (SELECT booked_by_user_id FROM bookings WHERE id = $1)"

ON_PAID_UPDATE = (
    "UPDATE bookings SET status = 'confirmed', payment_status = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
)

ON_PAID_ACCEPT_SERIES = "SELECT accept_series AS on FROM payments WHERE id = $1"

ON_PAID_SERIES_INVITED = """SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.offering_id = $1 AND b.player_id = $2 AND b.id <> $3 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at, s.id"""

ON_PAID_REFUND_UPDATE = "UPDATE bookings SET payment_status = 'refunded', updated_at = now() WHERE id = $1"


SNAPSHOT = f'SELECT {SNAPSHOT_COLUMNS}, card_timing AS "cardTiming" FROM bookings WHERE id = $1'


MARK_EXTERN_PAID = f"UPDATE bookings SET payment_status = 'paid_external', balance_due_cents = NULL, paid_external_at = now(), {PAID_WITH_CLAIMED_METHOD}, {CLEAR_CLAIM}, mark_paid_undo = $2, updated_at = now() WHERE id = $1"

MARK_EXTERN_PART_CLEARED = f"UPDATE bookings SET payment_status = 'due', balance_due_cents = $2, paid_external_at = now(), {PAID_WITH_CLAIMED_METHOD}, {CLEAR_CLAIM}, mark_paid_undo = $3, updated_at = now() WHERE id = $1"
