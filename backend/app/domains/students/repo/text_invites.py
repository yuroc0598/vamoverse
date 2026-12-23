PENDING_COUNT_SQL = "SELECT count(*)::int AS n FROM client_invites WHERE provider_id = $1 AND status = 'pending'"

HOLD_INVITE_SQL = "INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING"

HELD_INVITE_SQL = "SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'"
