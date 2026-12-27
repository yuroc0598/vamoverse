LESSON_REQUEST = (
    'SELECT r.id, r.status, r.kind, r.coach_provider_id AS "providerId", r.player_id AS "playerId",'
    ' r.booked_by_user_id AS "familyUserId", p.display_name AS "playerName", p.user_id AS player_user,'
    ' fu.display_name AS "familyName", cu.display_name AS "coachName", c.user_id AS "coachUserId"'
    " FROM lesson_requests r JOIN players p ON p.id = r.player_id JOIN users fu ON fu.id = r.booked_by_user_id"
    " JOIN providers c ON c.id = r.coach_provider_id JOIN users cu ON cu.id = c.user_id WHERE r.id = $1"
)
