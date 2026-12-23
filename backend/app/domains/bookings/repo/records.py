from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.payments.repo.direct import CLEAR_CLAIM
from app.shared.fees import processing_fee_sql

BOOKING_COLUMNS = (
    'b.id, b.session_id AS "sessionId", b.offering_id AS "offeringId", b.provider_id AS "providerId", '
    'b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId", b.status, '
    'b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.price_cents AS "priceCents", '
    f"CASE WHEN b.pay_method = 'card' THEN COALESCE(b.fee_share_cents, {processing_fee_sql('b.price_cents')}) ELSE 0 END AS \"processingFeeCents\", "
    'b.payment_status AS "paymentStatus", b.package_purchase_id AS "packagePurchaseId", '
    'b.hold_expires_at AS "holdExpiresAt", b.offer_expires_at AS "offerExpiresAt", b.waitlisted_at AS "waitlistedAt", '
    'b.created_at AS "createdAt", b.moved_by_coach AS "movedByCoach", b.order_id AS "orderId", b.fee_share_cents AS "feeShareCents"'
)

GET_BOOKING = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.id = $1"

GET_BOOKING_FOR_UPDATE = GET_BOOKING + " FOR UPDATE"

LOCK_SESSION_ADVISORY = "SELECT pg_advisory_xact_lock(hashtext(provider_id)) FROM sessions WHERE id = $1"

LOCK_SESSION_ROW = "SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE"

LOCK_PROVIDER = "SELECT pg_advisory_xact_lock(hashtext($1))"

SET_CHOICE = "UPDATE bookings SET pay_method = $2, card_timing = $3, updated_at = now() WHERE id = $1"

USER_NAME_BY_ID = "SELECT display_name AS name FROM users WHERE id = $1"

PLAYER_USER_BY_ID = 'SELECT user_id AS "userId" FROM players WHERE id = $1'

IS_WEEKLY = "SELECT repeat_weekdays IS NOT NULL AS weekly FROM offerings WHERE id = $1"

SEAT_GENDERS = f"SELECT p.gender FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"

CLASH = (
    f'SELECT b.player_name AS player, s.starts_at AS "startsAt" FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status IN {SEAT_SQL} '
    "WHERE s.provider_id = $1 AND s.id <> $2 AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3 ORDER BY s.starts_at, s.created_at, s.id LIMIT 1"
)


def overlap_sql(hosted_sql: str) -> str:
    return (
        f"SELECT 1 FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status IN {SEAT_SQL} "
        "WHERE s.provider_id = $1 AND s.id <> $2 AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3 "
        f"UNION ALL {hosted_sql} LIMIT 1"
    )


CLOSE_BOOKING = (
    "UPDATE bookings SET status = $2, payment_status = $3, cancelled_at = now(), hold_expires_at = NULL, "
    f"offer_expires_at = NULL, {CLEAR_CLAIM}, updated_at = now() WHERE id = $1"
)
