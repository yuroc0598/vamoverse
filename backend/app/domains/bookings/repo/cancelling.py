from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

OPEN_BOOKINGS = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2) FOR UPDATE"

REMOVED_BY_PROVIDER = "UPDATE bookings SET removed_by_provider = true, invite_withdrawn = $2 WHERE id = $1"

SESSION_CANCELLED = "UPDATE sessions SET status = 'cancelled', cancel_reason = $2, series_cancel = $3, updated_at = now() WHERE id = $1"

DECLINE_MOVE_PENDING = 'SELECT moved_at AS "movedAt" FROM bookings WHERE id = $1 AND moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2)'

DECLINE_MOVE_MARK = "UPDATE bookings SET move_declined_at = $2 WHERE id = $1"
