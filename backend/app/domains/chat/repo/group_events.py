from __future__ import annotations

from app.domains.events.repo.coverage import reg_days_sql

OFFERING_THREAD = """SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL AND archived_at IS NULL"""

SESSION_THREAD = """SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1 AND archived_at IS NULL"""

EVENT_THREAD = """SELECT id FROM conversations WHERE kind = 'event' AND event_id = $1"""

SESSION_RECIPIENTS = """SELECT DISTINCT booked_by_user_id AS id FROM bookings WHERE session_id = $1 AND status = ANY($2)"""

OFFERING_RECIPIENTS = (
    """SELECT DISTINCT b.booked_by_user_id AS id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND b.status = ANY($2)"""
)

LESSON_MOVES = """SELECT count(DISTINCT event_key)::int AS n FROM messages WHERE kind = 'update' AND update_kind = 'lesson_moved' AND subject_type = 'session' AND subject_id = $1"""

COURT_LOCK = """SELECT pg_advisory_xact_lock(hashtext($1))"""

SESSION_CANCEL_REASON = """SELECT cancel_reason_key AS key, cancel_note AS note FROM sessions WHERE id = $1"""

DAY_CANCEL_REASON = """SELECT cancel_reason AS reason FROM event_days WHERE id = $1"""

COURT_CHANGES = """SELECT count(DISTINCT event_key)::int AS n FROM messages WHERE kind = 'update' AND update_kind = 'court_changed' AND subject_type = 'session' AND subject_id = $1"""


CAMP_RECIPIENTS_SQL = f"""SELECT DISTINCT r.booked_by_user_id AS id FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND $2 = ANY({reg_days_sql("r", "o")}) AND r.status IN ('held','confirmed','offered')"""


EXISTING_PLAN = """SELECT audience FROM messages WHERE conversation_id = $1 AND event_key = $2 AND kind = 'update'"""

REWRITE_PLAN = """UPDATE messages SET body = CASE audience WHEN 'coach' THEN $3 ELSE $4 END, title = $5, created_at = now()
     WHERE conversation_id = $1 AND event_key = $2 AND kind = 'update'"""

DAY_COUNT_ON_DATE_SQL = (
    "SELECT count(*)::int AS n FROM event_days WHERE event_id = $1"
    " AND (starts_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date AND status IN ('scheduled', 'cancelled')"
)

SESSION_COUNT_ON_DATE_SQL = (
    "SELECT count(*)::int AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id"
    " WHERE s.offering_id = $1 AND (s.starts_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date"
    " AND s.status IN ('scheduled', 'cancelled', 'completed')"
)
