from __future__ import annotations

from app.domains.schedule.repo.sessions import SESSION_SELECT

SERIES_ROWS = (
    'SELECT b.id, b.session_id AS "sessionId" FROM bookings b'
    " JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'confirmed'"
    " AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz"
    " ORDER BY s.starts_at, s.created_at, s.id"
)


SERIES_SESSIONS = f"{SESSION_SELECT} WHERE s.id = ANY($1)"
