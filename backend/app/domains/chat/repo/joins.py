JOIN_REQUEST = (
    'SELECT b.id, b.status, b.provider_id AS "providerId", b.booked_by_user_id AS "familyUserId",'
    ' b.player_id AS "playerId", s.starts_at AS "startsAt", s.status AS "sessionStatus",'
    ' o.title AS "title", o.timezone AS "timezone", p.display_name AS "playerName", p.user_id AS player_user,'
    ' fu.display_name AS "familyName", cu.display_name AS "coachName", c.user_id AS "coachUserId"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " JOIN players p ON p.id = b.player_id JOIN users fu ON fu.id = b.booked_by_user_id"
    " JOIN providers c ON c.id = b.provider_id JOIN users cu ON cu.id = c.user_id WHERE b.id = $1"
)
