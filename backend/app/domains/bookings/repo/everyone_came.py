from __future__ import annotations

from app.domains.events.repo.coverage import reg_days_sql

SESSION_CONFIRMED = "SELECT id FROM bookings WHERE session_id = $1 AND status = 'confirmed' ORDER BY created_at, id"

EVENT_DAY = "SELECT starts_at AS \"startsAt\" FROM event_days WHERE id = $1 AND event_id = $2 AND status = 'scheduled'"


DAY_ATTENDANCE = (
    "INSERT INTO event_attendance (registration_id, event_day_id, status, marked_by_user_id) "
    "SELECT r.id, $2, 'present', $3 FROM event_registrations r JOIN event_options o ON o.id = r.option_id "
    f"WHERE r.event_id = $1 AND $2 = ANY({reg_days_sql()}) AND r.status = 'confirmed' "
    "ON CONFLICT (registration_id, event_day_id) DO NOTHING RETURNING registration_id AS id"
)
