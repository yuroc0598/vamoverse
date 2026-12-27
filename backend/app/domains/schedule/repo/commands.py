from __future__ import annotations

GENERATED_SQL = "SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at"

MOVE_COURT_SQL = "UPDATE bookings SET move_court_at = moved_at WHERE session_id = $1 AND status = ANY($2)"

MOVED_BOOKINGS_SQL = """SELECT id, provider_id AS "providerId", player_id AS "playerId", player_name AS "playerName", booked_by_user_id AS "bookedByUserId"
       FROM bookings WHERE session_id = $1 AND status = ANY($2)"""

WAITING_SQL = """SELECT DISTINCT s.id FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status = 'waitlisted'
           WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'"""

CANCEL_SERIES_SQL = "UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now() WHERE id = ANY($1) AND status = 'scheduled'"

WAITLIST_BEFORE_SQL = "SELECT id, player_name AS name FROM bookings WHERE session_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id"

MOVE_FROM_SQL = "SELECT starts_at AS \"startsAt\" FROM sessions WHERE id = $1 AND offering_id = $2 AND status = 'scheduled'"

MOVE_START_SQL = 'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1'

MOVE_FIRST_SQL = "SELECT s.id, s.starts_at AS \"startsAt\", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz ORDER BY s.starts_at LIMIT 1"


def move_ids_sql(from_start: bool) -> str:
    return "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz" + (
        " AND starts_at >= $3::timestamptz" if from_start else ""
    )


MOVE_SAME_SQL = (
    "SELECT s.starts_at AS \"startsAt\", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1 AND s.status = 'scheduled'"
)

CANCELLED_IDS_SQL = "SELECT id FROM sessions WHERE id = ANY($1) AND status = 'cancelled'"

SERIES_ROW_SQL = """SELECT o.id, o.title, o.kind, o.description, o.visibility, o.timezone, o.start_time::text AS "startTime", o.repeat_weekdays AS "repeatWeekdays",
           o.price_cents AS "priceCents", o.capacity, o.audience, o.status, o.provider_id AS "providerId",
           u.display_name AS "providerName", p.slug AS "providerSlug"
         FROM offerings o JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id WHERE o.id = $1"""

FIRST_SESSION_WINDOW_SQL = 'SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM sessions WHERE id = $1'
