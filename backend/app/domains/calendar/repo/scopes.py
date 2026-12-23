PLAYS_AS_SELF = """SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id
     WHERE (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AND pr.user_id <> $1
     UNION ALL SELECT 1 FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE p.user_id = $1 LIMIT 1"""

IS_HITTING_ONLY = "SELECT 1 FROM providers WHERE id = $1 AND offers_hitting AND NOT offers_coaching"
