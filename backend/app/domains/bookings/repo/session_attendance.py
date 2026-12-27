from __future__ import annotations

SESSION_ATTENDANCE = (
    'SELECT s.id AS "sessionId", s.status AS "sessionStatus", s.starts_at AS "startsAt",'
    ' b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS name, b.status'
    " FROM sessions s LEFT JOIN bookings b ON b.session_id = s.id AND b.status IN ('confirmed','attended','no_show')"
    " WHERE s.id = ANY($1)"
    " ORDER BY s.id, b.created_at, b.id"
)
