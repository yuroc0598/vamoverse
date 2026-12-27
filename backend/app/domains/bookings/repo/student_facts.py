from __future__ import annotations

STUDENT_SESSIONS = (
    'SELECT b.id AS "bookingId", s.id AS "sessionId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    " o.timezone, b.status FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.provider_id = $1 AND b.player_id = $2 AND s.status = 'scheduled' AND s.starts_at >= $3::timestamptz"
    " AND b.status IN ('held','invited','requested','confirmed','waitlisted','offered')"
    " ORDER BY s.starts_at, b.created_at, b.id"
)


PLAYER_OWNERS = 'SELECT id, user_id AS "userId", guardian_user_id AS "guardianUserId" FROM players WHERE id = ANY($1)'

PROVIDER_USER = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

BOOKING_PAYERS = 'SELECT id, player_id AS "playerId", sent_back_cents AS "backCents", not_received_at AS "deniedAt" FROM bookings WHERE id = ANY($1)'

REG_PAYERS = 'SELECT id, player_id AS "playerId", sent_back_cents AS "backCents", not_received_at AS "deniedAt" FROM event_registrations WHERE id = ANY($1)'
