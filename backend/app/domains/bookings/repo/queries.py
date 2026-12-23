from __future__ import annotations

from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.bookings.repo.confirm_texts import card_left_part_sql
from app.domains.bookings.repo.owed import OWED_AMOUNT_SQL, OWED_SQL, PLAYER_OWES_SQL
from app.domains.bookings.repo.records import BOOKING_COLUMNS
from app.domains.payments.repo.direct import claim_columns, shown_method_sql
from app.domains.payments.repo.order_status import payer_part_sql
from app.domains.payments.repo.refunds_due import refund_sums_sql
from app.domains.schedule.repo.sessions import SESSION_SELECT

MANAGED_PLAYER = "SELECT 1 FROM players WHERE id = $1 AND (user_id = $2 OR guardian_user_id = $2)"

ORDER_SIBLINGS = 'SELECT id, player_name AS "playerName" FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id'

MOVED_FROM = 'SELECT moved_from AS "from" FROM bookings WHERE id = $1'

PAYMENT_REVIEW = 'SELECT status, transferred, created_at AS "createdAt", resolved_at AS "resolvedAt" FROM booking_payment_reviews WHERE booking_id = $1'

CHANGE_STATE = 'SELECT moved_at AS "movedAt", move_answered_at AS "answeredAt" FROM bookings WHERE id = $1'

MOVE_PROMPT = (
    'SELECT moved_from AS "from", moved_at AS at, move_court_at AS "courtAt",'
    ' move_time_at AS "timeAt" FROM bookings WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL'
)

PENDING_PAYMENT = "SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'"

REFUND_SUMS = "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1"

PAID_SUMS = (
    "SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS n,"
    " COALESCE(sum(processing_fee_cents), 0)::int AS fee FROM payments"
    " WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')"
)

PLAYER_USER = 'SELECT user_id AS "userId" FROM players WHERE id = $1'


SHOWN_METHOD = f"SELECT {shown_method_sql('b')} AS method FROM bookings b WHERE b.id = $1"


COACH_AVATAR = "SELECT avatar_url AS photo FROM users WHERE id = $1"


def my_bookings(upcoming: bool) -> str:
    order = "s.starts_at ASC, b.id ASC" if upcoming else "s.starts_at DESC, b.id DESC"
    scope = "s.ends_at > $3::timestamptz AND b.status = ANY($2)" if upcoming else "(s.ends_at <= $3::timestamptz OR NOT (b.status = ANY($2)))"
    return (
        f'SELECT {BOOKING_COLUMNS}, {shown_method_sql("b")} AS "shownMethod", {payer_part_sql("b", "p", "$1")} AS "canShowPayerCardStatus"'
        " FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id"
        " WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1)"
        f" AND {scope} ORDER BY {order} LIMIT 100"
    )


PLAYER_IDS_OF_USER = "SELECT id FROM players WHERE user_id = $1"

SHARED_SESSION_COUNT = (
    "SELECT count(DISTINCT booked_by_user_id)::int AS n FROM bookings"
    " WHERE session_id = $1 AND booked_by_user_id <> $2 AND status IN ('confirmed','held','attended')"
)

WAIT_POSITION = "SELECT count(*)::int + 1 AS n FROM bookings WHERE session_id = $1 AND status = 'waitlisted' AND (waitlisted_at, created_at, id) < ($2, $3, $4)"

INVITE_REMINDER = "SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped"


ROSTER = (
    'SELECT b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName",'
    " p.guardian_user_id IS NOT NULL AS junior,"
    ' p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn,'
    ' p.utr_profile_id AS "utrProfileId", p.tier,'
    ' u.display_name AS "contactName", g.display_name AS "guardianName",'
    f' {coach_photo_part_sql("$2", "p")} AS "photoUrl",'
    ' b.status, b.pay_method AS "payMethod", b.card_timing AS "cardTiming",'
    ' b.payment_status AS "paymentStatus", b.price_cents AS "priceCents",'
    ' b.waitlisted_at AS "waitlistedAt", b.moved_at AS "movedAt",'
    ' b.move_answered_at AS "moveAnsweredAt", b.move_declined_at AS "moveDeclinedAt",'
    f' ({OWED_SQL}) AS owed, {PLAYER_OWES_SQL} AS "playerOwes", {OWED_AMOUNT_SQL} AS "owedAmount",'
    f" {claim_columns('b')},"
    f' ({INVITE_REMINDER}) AS "lastRemindedAt",'
    f" {refund_sums_sql('booking_id', 'b.id')},"
    " (SELECT COALESCE(sum(pm.refund_requested_cents + pm.fee_refund_requested_cents), 0)"
    ' FROM payments pm WHERE pm.booking_id = b.id)::int AS "cardBackCents",'
    " (SELECT COALESCE(sum(pm.fee_refund_requested_cents), 0)"
    ' FROM payments pm WHERE pm.booking_id = b.id)::int AS "cardFeeBackCents",'
    f' {card_left_part_sql("b.id")} AS "cardLeftCents"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " LEFT JOIN players p ON p.id = b.player_id JOIN users u ON u.id = b.booked_by_user_id"
    " LEFT JOIN users g ON g.id = p.guardian_user_id"
    " WHERE b.session_id = $1 AND b.provider_id = $2 AND b.status NOT IN ('expired')"
    " ORDER BY CASE b.status WHEN 'confirmed' THEN 0 WHEN 'attended' THEN 0 WHEN 'held' THEN 1"
    " WHEN 'invited' THEN 1 WHEN 'offered' THEN 1 WHEN 'requested' THEN 2 WHEN 'waitlisted' THEN 3 ELSE 4 END,"
    " b.waitlisted_at NULLS FIRST, b.created_at, b.id"
)


SESSIONS_BY_IDS = f"{SESSION_SELECT} WHERE s.id = ANY($1)"


SESSION_MINE = (
    'SELECT b.id, b.player_id AS "playerId", b.status FROM bookings b JOIN players p ON p.id = b.player_id'
    " WHERE b.session_id = $1 AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"
    " ORDER BY b.created_at DESC, b.id DESC"
)

ORDER_OWING_COUNT = (
    "SELECT 1 FROM bookings WHERE order_id = $1 AND payment_status IN ('due','failed') AND sent_at IS NULL"
    " AND status IN ('confirmed','attended','late_cancelled','no_show')"
)
