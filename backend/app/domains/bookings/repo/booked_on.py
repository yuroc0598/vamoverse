from __future__ import annotations

BOOKED_ON = (
    'SELECT s.id AS "sessionId", pr.user_id AS "providerUserId",'
    ' b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName",'
    ' p.user_id AS "playerUserId", p.guardian_user_id IS NOT NULL AS junior, b.status,'
    ' p.guardian_user_id AS "guardianUserId", g.display_name AS "guardianName"'
    " FROM sessions s JOIN providers pr ON pr.id = s.provider_id"
    " JOIN bookings b ON b.session_id = s.id"
    " LEFT JOIN players p ON p.id = b.player_id"
    " LEFT JOIN users g ON g.id = p.guardian_user_id"
    " WHERE s.id = ANY($1) AND b.status IN ('confirmed','held','invited','offered','attended','no_show')"
    " ORDER BY s.id, b.created_at, b.id"
)

BOOKED_ON_EVENTS = (
    'SELECT e.id AS "eventId",'
    " EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = e.id AND h.user_id = $2 AND h.status = 'accepted') AS \"viewerIsHost\","
    ' r.id AS "registrationId", r.player_id AS "playerId", r.player_name AS "playerName",'
    ' p.user_id AS "playerUserId", p.guardian_user_id IS NOT NULL AS junior, r.status,'
    ' p.guardian_user_id AS "guardianUserId", g.display_name AS "guardianName"'
    " FROM events e JOIN event_registrations r ON r.event_id = e.id"
    " LEFT JOIN players p ON p.id = r.player_id"
    " LEFT JOIN users g ON g.id = p.guardian_user_id"
    " WHERE e.id = ANY($1) AND r.status IN ('confirmed','held','invited','offered')"
    " ORDER BY e.id, r.created_at, r.id"
)
