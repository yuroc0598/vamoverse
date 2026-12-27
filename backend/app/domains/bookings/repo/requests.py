from __future__ import annotations

from app.domains.accounts.repo.players import PLAYER_COLUMNS
from app.domains.bookings.repo.records import BOOKING_COLUMNS
from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.schedule.repo.places import SESSION_PLACE

REQ_EXTRA = (
    'SELECT b.seen_starts_at AS "seenStartsAt", b.seen_place AS "seenPlace", b.seen_price_cents AS "seenPriceCents", '
    'b.seen_cancel_window_hours AS "seenCancelWindowHours", b.request_supersedes_id AS "requestSupersedesId", '
    'b.request_end_reason AS "requestEndReason" FROM bookings b WHERE b.id = $1'
)

SUPERSEDED_BY = "SELECT id FROM bookings WHERE request_supersedes_id = $1 ORDER BY created_at DESC LIMIT 1"

WAIT_POS = """SELECT 1 + count(*)::int AS pos FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' AND b.id <> $2
         AND (b.waitlisted_at, b.created_at, b.id) < (SELECT waitlisted_at, created_at, id FROM bookings WHERE id = $2)"""

WAIT_COUNT = "SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'waitlisted'"

SEAT_COUNT = (
    f"SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"
    " AND NOT (b.status = 'offered' AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at <= $2::timestamptz)"
)

OFFERED_HELD = (
    "SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status IN ('offered','invited')"
    " AND NOT (status = 'offered' AND offer_expires_at IS NOT NULL AND offer_expires_at <= $2::timestamptz)"
)

OPEN_INVITE_FOR = """SELECT b.id FROM bookings b WHERE b.session_id = $1 AND b.player_id = $2 AND b.id <> $3
         AND b.status = 'invited' ORDER BY b.created_at DESC LIMIT 1"""

REQ_TO_WAITLIST = (
    "UPDATE bookings SET status = 'waitlisted', waitlisted_at = clock_timestamp(), request_end_reason = 'added_to_waitlist', updated_at = now() WHERE id = $1"
)

REQ_DECLINE = "UPDATE bookings SET status = 'declined', request_end_reason = 'declined', updated_at = now() WHERE id = $1"

REQ_WITHDRAW = (
    "UPDATE bookings SET status = 'withdrawn', request_end_reason = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
)

REQ_SUPERSEDE = "UPDATE bookings SET status = 'superseded', request_end_reason = $2, updated_at = now() WHERE id = $1"

REQ_ACCEPTED_MARK = "UPDATE bookings SET request_end_reason = 'accepted', updated_at = now() WHERE id = $1"

OFFER_TAKE_CONFIRM = (
    "UPDATE bookings SET status = 'confirmed', payment_status = $2, hold_expires_at = NULL, offer_expires_at = NULL, "
    "request_end_reason = 'accepted', updated_at = now() WHERE id = $1"
)
OFFER_TAKE_DUE = "UPDATE bookings SET payment_status = 'due', updated_at = now() WHERE id = $1 AND status = 'offered'"
SNAPSHOT_REQUEST = (
    "UPDATE bookings b SET seen_starts_at = s.starts_at, seen_place = " + SESSION_PLACE + ", "
    "seen_price_cents = s.price_cents, seen_cancel_window_hours = pr.cancel_window_hours "
    "FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id "
    "LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id "
    "WHERE b.id = $1 AND s.id = b.session_id"
)

OFFER_EXPIRE_ONE = (
    "UPDATE bookings SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() "
    "WHERE id = $1 AND status = 'offered' RETURNING id"
)

BLOCK_BETWEEN = "SELECT created_at AS created_at FROM provider_blocks WHERE provider_id = $1 AND user_id = $2"

BOOKING_UPDATED_AT = "SELECT updated_at AS updated_at FROM bookings WHERE id = $1"

PLAYER_PHOTO = 'SELECT u.avatar_url AS "photoUrl" FROM players p LEFT JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id) WHERE p.id = $1'

WAIT_POS_MANY = """SELECT x.id, x.pos FROM (SELECT b.id, row_number() OVER (PARTITION BY b.session_id ORDER BY b.waitlisted_at, b.created_at, b.id)::int AS pos
  FROM bookings b WHERE b.session_id = ANY($1) AND b.status = 'waitlisted') x WHERE x.id = ANY($2)"""

BLOCKS_MANY = """SELECT pb.provider_id, pb.user_id, pb.created_at AS created_at FROM provider_blocks pb
  JOIN (SELECT unnest($1::text[]) AS pid, unnest($2::text[]) AS uid) pairs ON pairs.pid = pb.provider_id AND pairs.uid = pb.user_id"""

UPDATED_MANY = "SELECT id, updated_at AS updated_at FROM bookings WHERE id = ANY($1)"

SUPERSEDED_MANY = "SELECT request_supersedes_id AS rid, id, created_at FROM bookings WHERE request_supersedes_id = ANY($1) ORDER BY created_at DESC"

INVITES_MANY = "SELECT session_id, player_id, id, created_at FROM bookings WHERE session_id = ANY($1) AND player_id = ANY($2) AND status = 'invited' ORDER BY created_at DESC"

KEPT_TERMS = "SELECT price_cents AS price, cancel_window_hours AS window, late_cancel_fee_pct AS pct FROM bookings WHERE session_id = $1 AND player_id = $2 AND status IN ('invited', 'offered') ORDER BY created_at DESC LIMIT 1"

USER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

ASKED_BY_PHOTO = """SELECT CASE WHEN EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = $1 AND pc.player_id = $2 AND pc.status = 'active')
     AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = $1) AND ub.blocked_user_id = $3)
       OR (ub.blocker_user_id = $3 AND ub.blocked_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = $1)))
     AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $1 AND pb.user_id = $3)
     THEN (SELECT u.avatar_url FROM users u WHERE u.id = $3 AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL)
     END AS "photoUrl\""""

ROSTER_WAIT = """SELECT b.id, b.offer_expires_at AS "offerExpiresAt",
         CASE WHEN b.status = 'waitlisted' THEN (SELECT 1 + count(*)::int FROM bookings w WHERE w.session_id = b.session_id
           AND w.status = 'waitlisted' AND (w.waitlisted_at, w.created_at, w.id) < (b.waitlisted_at, b.created_at, b.id)) END AS "position"
       FROM bookings b WHERE b.session_id = $1 AND b.status IN ('waitlisted','offered','invited')"""

FIND_STATE = """SELECT b.id, b.status, b.offer_expires_at AS "offerExpiresAt", b.hold_expires_at AS "holdExpiresAt"
       FROM bookings b WHERE b.session_id = $1 AND b.player_id = $2 AND b.status = ANY($3) ORDER BY b.created_at DESC LIMIT 1"""

PICK_OVERLAP = f"""SELECT o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s
       JOIN offerings o ON o.id = s.offering_id
       JOIN bookings b ON b.session_id = s.id AND b.status IN {SEAT_SQL}
       WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2
       ORDER BY s.starts_at, s.id LIMIT 1"""

PAYMENT_BOOKING = 'SELECT booking_id AS "bookingId" FROM payments WHERE id = $1'

OPEN_CLASS_REQUEST = "SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2 AND status = 'requested' ORDER BY created_at DESC LIMIT 1"

SET_SUPERSEDES = "UPDATE bookings SET request_supersedes_id = $2 WHERE id = $1"

OFFERED_IDS = "SELECT id FROM bookings WHERE session_id = $1 AND status = 'offered'"

SET_CAPACITY = "UPDATE sessions SET capacity = $2, updated_at = now() WHERE id = $1"

OFFERED_NAMES = "SELECT player_name AS name FROM bookings WHERE session_id = $1 AND status = 'offered' ORDER BY waitlisted_at, created_at, id"

JOIN_BOOKINGS_MANY = (
    f"SELECT {BOOKING_COLUMNS}, "
    'b.seen_starts_at AS "seenStartsAt", b.seen_place AS "seenPlace", b.seen_price_cents AS "seenPriceCents", '
    'b.seen_cancel_window_hours AS "seenCancelWindowHours", b.request_supersedes_id AS "requestSupersedesId", '
    'b.request_end_reason AS "requestEndReason", (SELECT u.display_name FROM users u WHERE u.id = b.booked_by_user_id) AS "payerName", '
    "(SELECT CASE WHEN EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = b.provider_id AND pc.player_id = b.player_id AND pc.status = 'active') "
    "AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = b.provider_id) "
    "AND ub.blocked_user_id = b.booked_by_user_id) OR (ub.blocker_user_id = b.booked_by_user_id "
    "AND ub.blocked_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = b.provider_id))) "
    "AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = b.provider_id AND pb.user_id = b.booked_by_user_id) "
    "THEN (SELECT u.avatar_url FROM users u WHERE u.id = b.booked_by_user_id AND u.adult_confirmed_at IS NOT NULL "
    'AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL) END) AS "askerPhoto" '
    "FROM bookings b WHERE b.id = ANY($1)"
)

SEAT_COUNTS_MANY = (
    f"SELECT b.session_id AS id, count(*) FILTER (WHERE b.status IN {SEAT_SQL} AND NOT (b.status = 'offered' AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at <= $2::timestamptz))::int AS booked,"
    " count(*) FILTER (WHERE b.status IN ('offered','invited') AND NOT (b.status = 'offered' AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at <= $2::timestamptz))::int AS held,"
    " count(*) FILTER (WHERE b.status = 'waitlisted')::int AS waiting"
    " FROM bookings b WHERE b.session_id = ANY($1) GROUP BY b.session_id"
)

PLAYERS_WITH_PHOTO_MANY = (
    f"SELECT {PLAYER_COLUMNS}, "
    'u.avatar_url AS "photoUrl" FROM players p LEFT JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id) WHERE p.id = ANY($1)'
)

BOOKING_ASKER_NAME = "SELECT u.display_name AS name FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.id = $1"
