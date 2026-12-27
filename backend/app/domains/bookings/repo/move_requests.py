from __future__ import annotations

from app.domains.bookings.repo.invites import ghost_exclude_sql
from app.domains.payments.repo.direct import claim_columns
from app.domains.schedule.repo.sessions import SESSION_SELECT

CHANGE_COLUMNS = (
    'c.id, c.kind, c.asked_by AS "askedBy", c.asked_by_user_id AS "askedByUserId", c.provider_id AS "providerId",'
    ' c.state, c.applied_by AS "appliedBy", c.end_reason AS "endReason", c.ended_by_user_id AS "endedByUserId",'
    ' c.replaced_by AS "replacedBy", c.supersedes, c.reason_key AS "reasonKey", c.note, c.if_declined AS "ifDeclined",'
    ' c.answer_by AS "answerBy", c.coach_answer AS "coachAnswer", c.seq, c.roster_hash AS "rosterHash",'
    ' c.price_hash AS "priceHash", c.ended_at AS "endedAt", c.applied_at AS "appliedAt", c.created_at AS "createdAt"'
)

DATE_COLUMNS = (
    'd.id, d.change_id AS "changeId", d.session_id AS "sessionId", d.day_id AS "dayId", d.changes,'
    ' d.old_starts_at AS "oldStartsAt", d.old_ends_at AS "oldEndsAt", d.new_starts_at AS "newStartsAt",'
    ' d.new_ends_at AS "newEndsAt", d.old_court_id AS "oldCourtId", d.new_court_id AS "newCourtId",'
    ' d.old_place AS "oldPlace", d.new_place AS "newPlace", d.state'
)

ANSWER_COLUMNS = (
    'a.change_id AS "changeId", a.player_id AS "playerId", a.family_user_id AS "familyUserId", a.answer,'
    ' a.answered_at AS "answeredAt", a.back_total_cents AS "backTotalCents", a.back_json AS "backJson"'
)

GET_CHANGE = f"SELECT {CHANGE_COLUMNS} FROM move_changes c WHERE c.id = $1"

COACH_NAME = "SELECT u.display_name AS name FROM move_changes c JOIN providers p ON p.id = c.provider_id JOIN users u ON u.id = p.user_id WHERE c.id = $1"

LOCK_CHANGE = f"SELECT {CHANGE_COLUMNS} FROM move_changes c WHERE c.id = $1 FOR UPDATE"

LOCK_CHANGE_NOWAIT = f"SELECT {CHANGE_COLUMNS} FROM move_changes c WHERE c.id = $1 FOR UPDATE NOWAIT"

TRY_LOCK_SAVEPOINT = "SAVEPOINT move_cancel_try_lock"
TRY_LOCK_ROLLBACK = "ROLLBACK TO SAVEPOINT move_cancel_try_lock"
TRY_LOCK_RELEASE = "RELEASE SAVEPOINT move_cancel_try_lock"

OPEN_CHANGES_FOR_SESSION = (
    f"SELECT {CHANGE_COLUMNS} FROM move_changes c JOIN move_dates d ON d.change_id = c.id"
    " WHERE d.session_id = $1 AND c.state = 'open' ORDER BY c.created_at, c.id"
)

INSERT_CHANGE = (
    "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, state, reason_key, note, if_declined,"
    " answer_by, coach_answer, seq, roster_hash, price_hash, supersedes)"
    " VALUES ($1, $2, $3, $4, $5, 'open', $6, $7, $8, $9, $10, 1, $11, $12, $13)"
)


END_CHANGE = (
    "UPDATE move_changes SET state = $2, end_reason = $3, ended_by_user_id = $4, ended_at = now(), seq = seq + 1, updated_at = now()"
    ' WHERE id = $1 RETURNING seq AS "seq"'
)

SET_COACH_ANSWER = "UPDATE move_changes SET coach_answer = $2, seq = seq + 1, updated_at = now() WHERE id = $1"


APPLY_CHANGE = 'UPDATE move_changes SET state = $2, applied_by = $3, applied_at = now(), seq = seq + 1, updated_at = now() WHERE id = $1 RETURNING seq AS "seq"'

REPLACE_CHANGE = "UPDATE move_changes SET state = $2, replaced_by = $3, seq = seq + 1, updated_at = now() WHERE id = $1"

INSERT_DATE = (
    "INSERT INTO move_dates (id, change_id, session_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at,"
    " new_ends_at, old_court_id, new_court_id, old_place, new_place)"
    " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"
)

DATES_OF = f"SELECT {DATE_COLUMNS} FROM move_dates d WHERE d.change_id = $1 ORDER BY d.old_starts_at, d.id"

TOUCH_CHANGE = "UPDATE move_changes SET seq = seq + 1, updated_at = now() WHERE id = $1"

SET_DATE_STATE = "UPDATE move_dates SET state = $2 WHERE id = $1"

ANSWERS_OF = f"SELECT {ANSWER_COLUMNS} FROM move_answers a WHERE a.change_id = $1"


UPSERT_ANSWER = (
    "INSERT INTO move_answers (change_id, player_id, family_user_id, answer) VALUES ($1, $2, $3, 'pending') ON CONFLICT (change_id, player_id) DO NOTHING"
)

SET_ANSWER = "UPDATE move_answers SET answer = $3, answered_at = now() WHERE change_id = $1 AND player_id = $2"


OWN_SEEN = "UPDATE move_answers SET answer = 'seen', answered_at = now() WHERE change_id = $1 AND family_user_id = $2 AND answer = 'pending'"

TOLD_PENDING = "UPDATE move_answers SET answer = 'told' WHERE change_id = $1 AND answer = 'pending'"

ANSWER_ONE = f"SELECT {ANSWER_COLUMNS} FROM move_answers a WHERE a.change_id = $1 AND a.player_id = $2"


BACK_ONLY = "UPDATE move_answers SET back_total_cents = $3, back_json = $4 WHERE change_id = $1 AND player_id = $2"

ASKED_PLAYER_USERS = 'SELECT id, user_id AS "userId" FROM players WHERE id = ANY($1)'


SESSION_ROSTER_OPEN = (
    'SELECT b.id, b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId",'
    ' u.display_name AS "bookedByName",'
    ' b.status, b.price_cents AS "priceCents", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    ' b.fee_share_cents AS "feeShareCents", b.order_id AS "orderId", b.card_timing AS "cardTiming"'
    " FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.session_id = $1 AND b.status = ANY($2) ORDER BY b.created_at, b.id"
)

BOOKING_ON_SESSION = (
    'SELECT b.id, b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId",'
    ' u.display_name AS "bookedByName",'
    ' b.status, b.price_cents AS "priceCents", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    ' b.fee_share_cents AS "feeShareCents", b.order_id AS "orderId", b.card_timing AS "cardTiming",'
    ' b.move_off_change_id AS "moveOffChangeId"'
    " FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.session_id = $1 AND b.player_id = $2 ORDER BY b.created_at DESC LIMIT 1"
)

NEWEST_OPEN_FOR_SESSION = (
    f"SELECT {CHANGE_COLUMNS} FROM move_changes c JOIN move_dates d ON d.change_id = c.id"
    " WHERE d.session_id = $1 AND c.state = 'open' ORDER BY c.created_at DESC, c.id DESC LIMIT 1"
)

BOOKING_AFTER = "SELECT 1 FROM bookings WHERE session_id = $1 AND status = ANY($2) AND created_at > $3 LIMIT 1"

NEWEST_CHANGE_FOR_SESSION = (
    f"SELECT {CHANGE_COLUMNS} FROM move_changes c JOIN move_dates d ON d.change_id = c.id JOIN sessions s ON s.id = d.session_id"
    " WHERE d.session_id = $1 AND s.starts_at > $2 ORDER BY c.created_at DESC, c.id DESC LIMIT 1"
)

CHANGES_BY_IDS = f"SELECT {CHANGE_COLUMNS} FROM move_changes c WHERE c.id = ANY($1)"

DATES_OF_MANY = f"SELECT {DATE_COLUMNS} FROM move_dates d WHERE d.change_id = ANY($1) ORDER BY d.old_starts_at, d.id"

ANSWERS_OF_MANY = f"SELECT {ANSWER_COLUMNS} FROM move_answers a WHERE a.change_id = ANY($1)"

BOOKINGS_BY_SESSIONS = (
    'SELECT b.id, b.session_id AS "sessionId", b.created_at, b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId",'
    ' u.display_name AS "bookedByName",'
    ' b.status, b.price_cents AS "priceCents", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    ' b.fee_share_cents AS "feeShareCents", b.order_id AS "orderId", b.card_timing AS "cardTiming",'
    ' b.move_off_change_id AS "moveOffChangeId"'
    " FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.session_id = ANY($1)"
)

ORDER_SPOTS_MANY = (
    'SELECT b.order_id AS "orderId", b.id, b.price_cents AS "priceCents", b.fee_share_cents AS "feeShareCents"'
    " FROM bookings b WHERE b.order_id = ANY($1) ORDER BY b.created_at, b.id"
)

SCHEDULED_CHARGE_MANY = (
    "SELECT booking_id, id, charge_at FROM payments WHERE booking_id = ANY($1)"
    " AND purpose = 'booking' AND mode = 'off_session' AND status IN ('pending', 'failed')"
)

SPANS_FOR_USERS = (
    'SELECT b.booked_by_user_id AS "userId", s.id AS "sessionId", o.title AS "title", s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    ' s.capacity AS "capacity", string_agg(DISTINCT b.player_name, chr(31)) AS "names"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
    " WHERE b.booked_by_user_id = ANY($1) AND b.status = ANY($2) AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3"
    " GROUP BY b.booked_by_user_id, s.id, o.title, s.starts_at, s.ends_at, s.capacity"
    " ORDER BY s.starts_at"
)

USERS_BY_IDS = 'SELECT id, display_name AS "name" FROM users WHERE id = ANY($1)'

BOOKING_RULES_MANY = """SELECT b.id, COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "cancelWindowHours",
       COALESCE(b.late_cancel_fee_pct, pr.late_cancel_fee_pct) AS "lateCancelFeePct",
       COALESCE(b.no_show_fee_pct, pr.no_show_fee_pct) AS "noShowFeePct"
     FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = ANY($1)"""

CLAIMS_FOR_BOOKINGS = f"SELECT b.id, {claim_columns('b')} FROM bookings b WHERE b.id = ANY($1)"

SESSIONS_BY_IDS = f"{SESSION_SELECT} WHERE s.id = ANY($1)"


OPEN_CHANGES_FOR_SESSIONS = (
    f'SELECT {CHANGE_COLUMNS}, d.session_id AS "dateSessionId" FROM move_changes c JOIN move_dates d ON d.change_id = c.id'
    " WHERE d.session_id = ANY($1) AND c.state = 'open' ORDER BY c.created_at DESC, c.id DESC"
)

OPEN_CHANGES_FOR_DAYS = (
    f'SELECT {CHANGE_COLUMNS}, d.day_id AS "dateDayId" FROM move_changes c JOIN move_dates d ON d.change_id = c.id'
    " WHERE d.day_id = ANY($1) AND c.state = 'open' ORDER BY c.created_at DESC, c.id DESC"
)


OPEN_ASKING_TIME = (
    "SELECT d.id FROM move_dates d JOIN move_changes c ON c.id = d.change_id"
    " WHERE c.state = 'open' AND d.state = 'open' AND d.session_id = ANY($1)"
    " AND d.new_starts_at < $3 AND d.new_ends_at > $2 LIMIT 1"
)


FAMILY_SPANS = (
    'SELECT s.id AS "sessionId", o.title AS "title", s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    ' s.capacity AS "capacity", string_agg(DISTINCT b.player_name, chr(31)) AS "names" FROM bookings b'
    " JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
    " WHERE b.booked_by_user_id = $1 AND b.status = ANY($2) AND s.status = 'scheduled' AND s.id <> $3"
    " AND s.starts_at < $5 AND s.ends_at > $4 GROUP BY s.id, o.title, s.starts_at, s.ends_at, s.capacity"
    " ORDER BY s.starts_at LIMIT 5"
)


OFFERING_OVERLAP = (
    'SELECT s.id AS "id", o.title AS "title", s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s'
    " JOIN offerings o ON o.id = s.offering_id"
    " WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.id <> ALL($2)"
    " AND s.starts_at < $4 AND s.ends_at > $3 AND " + ghost_exclude_sql("s") + " ORDER BY s.starts_at LIMIT 1"
)


SESSIONS_OVERLAP = (
    'SELECT s.id AS "id" FROM sessions s'
    " WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.id <> ALL($2)"
    " AND s.starts_at < $4 AND s.ends_at > $3 AND " + ghost_exclude_sql("s") + " ORDER BY s.starts_at"
)


CANCEL_SESSION_QUIET = "UPDATE sessions SET status = 'cancelled', updated_at = now() WHERE id = $1"

USER_NAME = 'SELECT display_name AS "name" FROM users WHERE id = $1'


SERIES_SESSIONS_FROM = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 ORDER BY starts_at, id"

MARK_OFF = "UPDATE bookings SET move_off_change_id = $2 WHERE id = $1"


ORDER_SPOTS = (
    'SELECT b.id, b.price_cents AS "priceCents", b.fee_share_cents AS "feeShareCents" FROM bookings b WHERE b.order_id = $1 ORDER BY b.created_at, b.id'
)

SCHEDULED_CHARGE = (
    "SELECT id, charge_at FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session' AND status IN ('pending', 'failed') LIMIT 1"
)

MARK_MOVED_BOOKED = "UPDATE bookings SET moved_by_coach = true, moved_at = now(), move_answered_at = NULL, move_reminded_at = NULL WHERE session_id = $1 AND status = ANY($2) AND status <> 'invited' AND COALESCE(player_id <> ALL($3), true)"


CLEAR_MOVED_FOR = "UPDATE bookings SET moved_by_coach = false WHERE session_id = $1 AND player_id = ANY($2)"


SET_ANSWERED_FOR = "UPDATE bookings SET move_answered_at = now() WHERE session_id = $1 AND player_id = ANY($2)"

SET_OK_FOR = (
    "UPDATE bookings b SET move_answered_at = now() FROM move_dates d JOIN move_changes c ON c.id = d.change_id"
    " WHERE c.id = $1 AND b.session_id = d.session_id AND b.player_id = ANY($2) AND b.moved_at <= c.applied_at AND b.move_answered_at IS NULL"
)

_NEWEST_FOR = (
    "NOT EXISTS (SELECT 1 FROM move_dates d2 JOIN move_changes c2 ON c2.id = d2.change_id"
    " WHERE {same} AND c2.state = 'applied' AND (c2.applied_at, c2.id) > (c.applied_at, c.id))"
)

STILL_BOOKED = (
    'SELECT c.id AS "changeId", b.player_id AS "playerId" FROM move_changes c JOIN move_dates d ON d.change_id = c.id'
    " JOIN sessions s ON s.id = d.session_id AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz"
    " JOIN bookings b ON b.session_id = s.id AND b.status = ANY($3)"
    f" WHERE c.id = ANY($1) AND c.state = 'applied' AND {_NEWEST_FOR.format(same='d2.session_id = d.session_id')}"
    ' UNION SELECT c.id AS "changeId", r.player_id AS "playerId" FROM move_changes c JOIN move_dates d ON d.change_id = c.id'
    " JOIN event_days e ON e.id = d.day_id AND e.status = 'scheduled' AND e.starts_at > $2::timestamptz"
    " JOIN event_registrations r ON r.event_id = e.event_id AND r.status IN ('held', 'confirmed', 'offered')"
    " JOIN event_options o ON o.id = r.option_id AND e.id = ANY(COALESCE(r.day_ids, o.day_ids))"
    f" WHERE c.id = ANY($1) AND c.state = 'applied' AND {_NEWEST_FOR.format(same='d2.day_id = d.day_id')}"
)

TOUCH_MOVED = "UPDATE bookings SET moved_at = now(), move_answered_at = NULL WHERE session_id = $1 AND status = ANY($2)"

PROVIDER_OF_USER = "SELECT id FROM providers WHERE user_id = $1"

COACH_BUSY = (
    'SELECT s.id AS "id", NULL::text AS "dayId", o.title AS "title", s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    ' s.offering_id AS "offeringId", s.capacity AS "capacity" FROM sessions s JOIN offerings o ON o.id = s.offering_id'
    " WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.id <> ALL($2)"
    " AND s.starts_at < $6 AND s.ends_at > $5 AND " + ghost_exclude_sql("s") + " UNION SELECT NULL::text, d.id,"
    " e.title, d.starts_at, d.ends_at, NULL::text, e.capacity"
    " FROM event_days d JOIN events e ON e.id = d.event_id"
    " WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND e.status = 'published'"
    " AND ($3::text IS NULL OR d.event_id <> $3) AND d.id <> ALL($4) AND d.starts_at < $6 AND d.ends_at > $5"
    " UNION SELECT s.id, NULL::text, o.title, s.starts_at, s.ends_at, s.offering_id, s.capacity"
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
    " LEFT JOIN players p ON p.id = b.player_id"
    " WHERE (b.booked_by_user_id = $7 OR p.user_id = $7) AND b.status IN ('confirmed','held')"
    " AND s.status = 'scheduled' AND s.id <> ALL($2) AND s.starts_at < $6 AND s.ends_at > $5"
    ' ORDER BY "startsAt", "id"'
)

ROSTER_NAMES = (
    'SELECT b.session_id AS "sessionId", b.player_name AS "playerName" FROM bookings b LEFT JOIN players p ON p.id = b.player_id'
    " WHERE b.session_id = ANY($1) AND b.status IN ('confirmed','held') AND b.booked_by_user_id <> $2"
    " ORDER BY b.player_name, b.id"
)

EXPIRED_OPEN = "SELECT id FROM move_changes WHERE state = 'open' AND answer_by <= $1 ORDER BY answer_by, id LIMIT 500"
