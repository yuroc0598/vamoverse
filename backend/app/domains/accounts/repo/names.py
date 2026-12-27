TWIN_NAMES_SQL = (
    'SELECT u.id AS "userId", u.display_name AS name, u.username AS username,'
    " EXISTS (SELECT 1 FROM users v WHERE v.id <> u.id AND v.display_name = u.display_name"
    " AND v.onboarded_at IS NOT NULL AND v.deleted_at IS NULL) AS twin"
    " FROM users u WHERE u.id = ANY($1)"
)

CHILD_NAME_SQL = (
    "SELECT p.display_name AS name FROM players p WHERE p.id = $2 AND p.removed_at IS NULL"
    " AND (p.guardian_user_id = $1 OR p.user_id = $1"
    " OR EXISTS (SELECT 1 FROM bookings b JOIN providers pr ON pr.id = b.provider_id"
    " WHERE b.player_id = p.id AND pr.user_id = $1)"
    " OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " JOIN providers pr ON pr.id = e.creator_provider_id WHERE r.player_id = p.id AND pr.user_id = $1))"
)
