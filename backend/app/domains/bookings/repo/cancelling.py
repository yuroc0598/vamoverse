from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

OPEN_BOOKINGS = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2) FOR UPDATE"

REMOVED_BY_PROVIDER = "UPDATE bookings SET removed_by_provider = true, invite_withdrawn = $2 WHERE id = $1"

SESSION_CANCELLED = "UPDATE sessions SET status = 'cancelled', cancel_reason = $2, series_cancel = $3, cancel_reason_key = $4, cancel_note = $5, updated_at = now() WHERE id = $1"

DAY_OPEN_BOOKINGS = """SELECT count(*) AS n FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at >= $2::timestamptz AND s.starts_at < $3::timestamptz
     AND b.status IN ('held','invited','requested','confirmed','waitlisted','offered')"""

DECLINE_MOVE_PENDING = 'SELECT moved_at AS "movedAt" FROM bookings WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2)'

DECLINE_MOVE_MARK = "UPDATE bookings SET move_declined_at = $2 WHERE id = $1"

MARK_MOVED_BY_COACH = "UPDATE bookings SET moved_by_coach = true, updated_at = now() WHERE id = $1"

MARK_CANCELLED = "UPDATE bookings SET status = 'cancelled', updated_at = now() WHERE id = $1"

FAMILY_SESSION_BOOKINGS = (
    f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = 'confirmed'"
    " AND (b.booked_by_user_id = $2 OR b.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"
    " ORDER BY b.player_name, b.id"
)

ORDER_PRICED_SPOTS = (
    'SELECT id, price_cents AS "priceCents", fee_share_cents AS "feeShareCents" FROM bookings'
    " WHERE order_id = $1 AND price_cents > 0 ORDER BY order_position, created_at, id"
)

SET_CANCEL_REASON = "UPDATE bookings SET cancel_reason_key = $2, cancel_note = $3, updated_at = now() WHERE id = $1"

SET_CANCEL_REPORTED = "UPDATE bookings SET cancel_reported_cents = $2, cancel_reported_method = $3 WHERE id = $1"

SET_CANCEL_BILL_DROP = "UPDATE bookings SET cancel_bill_drop_cents = $2 WHERE id = $1"

BILL_TOTAL = """SELECT COALESCE(sum(b.price_cents + COALESCE(b.fee_share_cents, 0)), 0)::int AS total FROM bookings b
     WHERE b.order_id = $1 AND b.status IN ('held','offered','invited','confirmed')
     AND b.payment_status IN ('due','failed') AND b.pay_method = 'card'"""

DROPPED_CHARGE = (
    "SELECT charge_at AS \"chargeAt\" FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session'"
    " AND status = 'canceled' ORDER BY charge_at DESC, id DESC LIMIT 1"
)
