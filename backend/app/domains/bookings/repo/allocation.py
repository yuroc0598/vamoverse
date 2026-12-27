from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

APPLY_BEFORE = "SELECT status FROM bookings WHERE id = $1"

APPLY_UPDATE = """UPDATE bookings SET status = $2, payment_status = $3, package_purchase_id = $4,
       hold_expires_at = CASE WHEN $2 = 'held' THEN $5::timestamptz END,
       offer_expires_at = CASE WHEN $2 IN ('offered','invited') THEN $5::timestamptz END, updated_at = now(),
       owed_since = CASE WHEN $2 = 'confirmed' AND owed_since IS NULL THEN now() ELSE owed_since END
     WHERE id = $1"""

USE_CREDIT_UPDATE = (
    "UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, pay_method = NULL, card_timing = NULL, updated_at = now() WHERE id = $1"
)

INVITE_CREDIT_CONFIRM = (
    "UPDATE bookings SET status = 'confirmed', payment_status = 'credit', package_purchase_id = $2, pay_method = NULL, card_timing = NULL,"
    " hold_expires_at = NULL, offer_expires_at = NULL, owed_since = CASE WHEN owed_since IS NULL THEN now() ELSE owed_since END,"
    " updated_at = now() WHERE id = $1"
)

PROMOTE_WAITING = (
    f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' "
    "AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $2 AND pb.user_id = b.booked_by_user_id) "
    "ORDER BY b.waitlisted_at, b.created_at, b.id FOR UPDATE"
)

WAITING_KIDS = "SELECT player_name AS name FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status = 'waitlisted' ORDER BY waitlisted_at, id"

ADMIT_OWNED = 'SELECT session_id AS "sessionId", player_name AS "playerName" FROM bookings WHERE id = $1 AND provider_id = $2'

ADMIT_CANDIDATE = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.id = $1 FOR UPDATE"

REFRESH_INVITED = "UPDATE bookings SET offer_expires_at = $2, updated_at = now() WHERE session_id = $1 AND status = 'invited'"

REFRESH_OFFERED = "UPDATE bookings SET offer_expires_at = $2, updated_at = now() WHERE session_id = $1 AND status = 'offered'"

DECLINE_UPDATE = "UPDATE bookings SET status = 'declined', updated_at = now() WHERE id = $1"

LET_GO_EXPIRE = """UPDATE bookings SET status = 'expired', hold_expires_at = NULL, updated_at = now()
     WHERE status = 'held' AND (id = $1 OR ($2::text IS NOT NULL AND order_id = $2)) RETURNING id"""

EXPIRE_SELECT = """SELECT id, session_id AS "sessionId", status, offer_expires_at AS "offerExpiresAt" FROM bookings
     WHERE (status = 'held' AND hold_expires_at < now()) OR (status IN ('offered','invited') AND offer_expires_at < now()) LIMIT 500"""

EXPIRE_SIBLINGS = "UPDATE bookings SET status = 'expired', hold_expires_at = NULL, updated_at = now() WHERE order_id = $1 AND status = 'held' RETURNING id"


EXPIRE_UPDATE = (
    f"UPDATE bookings b SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() "
    "WHERE b.id = $1 AND ((b.status = 'held' AND b.hold_expires_at < now()) OR (b.status IN ('offered','invited') AND b.offer_expires_at < now())) "
    f"RETURNING {BOOKING_COLUMNS}"
)

SYNC_OFFER_PRICE = "UPDATE bookings SET price_cents = $2, updated_at = now() WHERE id = $1"

SYNC_SPOT_PRICE = "UPDATE bookings SET price_cents = $2, cancel_window_hours = $3, updated_at = now() WHERE id = $1"
