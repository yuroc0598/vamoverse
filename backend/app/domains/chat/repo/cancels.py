CANCEL_BOOKINGS = (
    'SELECT b.id, b.session_id AS "sessionId", b.offering_id AS "offeringId", b.provider_id AS "providerId",'
    ' b.player_id AS "playerId", b.booked_by_user_id AS "familyUserId", p.display_name AS "playerName",'
    " p.user_id AS player_user, COALESCE(date_part('year', p.birth_date)::int, p.birth_year) AS birth_year,"
    ' s.starts_at AS "startsAt", o.kind AS "kind", o.title AS "title", o.timezone AS "timezone"'
    " FROM bookings b JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id"
    " JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])"
)

CANCEL_REGS = (
    'SELECT r.id, r.event_id AS "eventId", r.provider_id AS "providerId", r.player_id AS "playerId",'
    ' r.booked_by_user_id AS "familyUserId", r.player_name AS "playerName",'
    " p.user_id AS player_user, COALESCE(date_part('year', p.birth_date)::int, p.birth_year) AS birth_year,"
    ' e.title AS "title", e.timezone AS "timezone"'
    " FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id JOIN events e ON e.id = r.event_id"
    " WHERE r.id = ANY($1::text[])"
)

CANCEL_DAY = "SELECT starts_at FROM event_days WHERE id = $1"

REG_DAY_STARTS = (
    "SELECT r.id AS reg, d.starts_at FROM event_registrations r JOIN event_options o ON o.id = r.option_id"
    " JOIN event_days d ON d.id = ANY(COALESCE(r.day_ids, o.day_ids))"
    " WHERE r.id = ANY($1::text[]) AND d.status = 'scheduled' ORDER BY d.starts_at, d.id"
)

TOOK_DAY_STARTS = "SELECT id, starts_at FROM event_days WHERE id = ANY($1::text[]) ORDER BY starts_at, id"

PROVIDER_USER = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'
