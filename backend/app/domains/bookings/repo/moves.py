from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

MARK_MOVED = "UPDATE bookings SET moved_by_coach = true, moved_at = now(), move_answered_at = NULL, move_reminded_at = NULL WHERE session_id = ANY($1) AND status = ANY($2)"

ANSWER_MOVE = (
    "UPDATE bookings SET move_answered_at = now() WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2) RETURNING id"
)

REMIND_DUE = (
    f'SELECT {BOOKING_COLUMNS}, o.title, s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id '
    "WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NULL AND b.move_reminded_at IS NULL AND b.status = ANY($1) AND b.status <> 'invited' "
    "AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND s.starts_at <= $2::timestamptz + interval '24 hours' AND b.moved_at < s.starts_at - interval '24 hours' LIMIT 500"
)

REMIND_CLAIM = "UPDATE bookings SET move_reminded_at = now() WHERE id = $1 AND move_reminded_at IS NULL AND move_answered_at IS NULL RETURNING id"

RECORD_MOVED_FROM = "UPDATE bookings SET moved_from = CASE WHEN moved_at IS NOT NULL AND move_answered_at IS NULL AND moved_from IS NOT NULL THEN moved_from ELSE $2 END WHERE session_id = $1 AND status = ANY($3)"

OPEN_WITH_MOVED_FROM = f'SELECT {BOOKING_COLUMNS}, b.moved_from AS "movedFrom" FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2)'

OPEN_WITH_MOVED_AT = f'SELECT {BOOKING_COLUMNS}, b.moved_at AS "movedAt" FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2)'

SYNC_MOVE_TIME = "UPDATE bookings SET move_time_at = moved_at WHERE session_id = $1 AND status = ANY($2)"

SYNC_MOVE_COURT = "UPDATE bookings SET move_court_at = moved_at WHERE session_id = $1 AND status = ANY($2)"
