INVITE_COACH_SQL = "SELECT u.display_name AS name, pr.timezone FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"

INVITE_OFFERING_SQL = (
    "SELECT o.id, o.title, (SELECT '/s/' || s.id FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled'"
    " AND s.starts_at > $3::timestamptz ORDER BY s.starts_at LIMIT 1) AS link"
    " FROM offerings o WHERE o.id = $1 AND o.provider_id = $2 AND o.status = 'active'"
)

INVITE_EVENT_SQL = "SELECT e.id, e.title, '/e/' || e.id AS link FROM events e WHERE e.id = $1 AND e.creator_provider_id = $2 AND e.status = 'published'"

INVITE_ROWS_SQL = (
    'SELECT p.id AS "playerId", p.display_name AS name, COALESCE(p.user_id, p.guardian_user_id) AS "contactUserId",'
    " CASE WHEN $3::text IS NOT NULL THEN EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $3 AND b.player_id = p.id AND b.status IN ('confirmed','invited','requested','held') AND s.starts_at > $5::timestamptz)"
    " ELSE EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = $4 AND r.player_id = p.id AND r.status IN ('held','confirmed','waitlisted','offered')) END AS already,"
    " EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = $1 AND bl.user_id = COALESCE(p.user_id, p.guardian_user_id))"
    " OR EXISTS (SELECT 1 FROM user_blocks ub JOIN providers bp ON bp.id = $1"
    " WHERE (ub.blocker_user_id = bp.user_id AND ub.blocked_user_id = COALESCE(p.user_id, p.guardian_user_id))"
    " OR (ub.blocked_user_id = bp.user_id AND ub.blocker_user_id = COALESCE(p.user_id, p.guardian_user_id))) AS blocked"
    " FROM clients c JOIN players p ON p.id = c.player_id"
    " WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND c.player_id = ANY($2::text[]) ORDER BY p.display_name, p.id"
)

INVITE_DEDUPE_SQL = "SELECT 1 FROM notifications WHERE dedupe_key = $1"
