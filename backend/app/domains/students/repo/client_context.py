from app.domains.find.repo.player_visibility import ADULT_VISIBLE_WHERE

VISIBLE_SQL = f"SELECT 1 FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE {ADULT_VISIBLE_WHERE}"


OWN_CLIENT_SQL = (
    'SELECT p.id AS "playerId" FROM clients c JOIN players p ON p.id = c.player_id'
    " WHERE c.provider_id = $1 AND c.status = 'active' AND p.user_id = $2 AND p.guardian_user_id IS NULL AND p.removed_at IS NULL"
)
