COACH_PHONE_SQL = "SELECT u.phone FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1"

PENDING_COUNT_SQL = "SELECT count(*)::int AS n FROM client_invites WHERE provider_id = $1 AND status = 'pending'"

INSERT_INVITE_SQL = "INSERT INTO client_invites (id, provider_id, name, email, phone) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id"

KNOWN_CONTACTS_SQL = "SELECT email, phone FROM client_invites WHERE provider_id = $1 AND (lower(email) = ANY($2) OR phone = ANY($3))"

LIST_INVITES_SQL = (
    'SELECT i.id, i.name, i.email, i.phone, i.created_at AS "createdAt", u.display_name AS "coachName", pr.slug, pr.invite_code AS code'
    " FROM client_invites i JOIN providers pr ON pr.id = i.provider_id JOIN users u ON u.id = pr.user_id"
    " WHERE i.provider_id = $1 AND i.status = 'pending' ORDER BY i.name, i.id"
)

REMOVE_INVITE_SQL = "DELETE FROM client_invites WHERE id = $1 AND provider_id = $2 AND status = 'pending'"
