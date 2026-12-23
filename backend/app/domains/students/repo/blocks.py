def family_match(col: str, player: str) -> str:
    return f"({col} = $2 OR {player} IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"


IS_BLOCKED = "SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2"

COACH_USER = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

LOCK_PAIR = "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))"

INSERT_PROVIDER_BLOCK = "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"


BLOCK_BOOKINGS_SQL = (
    "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id"
    f" WHERE s.provider_id = $1 AND {family_match('b.booked_by_user_id', 'b.player_id')}"
    " AND b.status IN ('waitlisted','offered','held','invited','requested')"
    " AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, b.id"
)


BLOCK_REGS_SQL = (
    "SELECT r.id FROM event_registrations r JOIN events e ON e.id = r.event_id"
    f" WHERE e.creator_provider_id = $1 AND {family_match('r.booked_by_user_id', 'r.player_id')}"
    " AND r.status IN ('waitlisted','offered','held')"
    " ORDER BY r.created_at, r.id"
)


CAN_REACH_SQL = (
    "SELECT 1 AS y FROM providers pr JOIN user_blocks ub ON (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $2)"
    " OR (ub.blocker_user_id = $2 AND ub.blocked_user_id = pr.user_id) WHERE pr.id = $1 LIMIT 1"
)

EITHER_BLOCKED_SQL = (
    "SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $1)"
    " UNION ALL"
    " SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id"
    " WHERE (pr.user_id = $1 AND pb.user_id = $2) OR (pr.user_id = $2 AND pb.user_id = $1) LIMIT 1"
)

REPORT_PAIR_SQL = (
    "SELECT 1 FROM message_reports r"
    " WHERE ((r.reporter_user_id = $1 AND r.reported_user_id = $2) OR (r.reporter_user_id = $2 AND r.reported_user_id = $1))"
    " AND (EXISTS (SELECT 1 FROM user_blocks ub"
    " WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = $2) OR (ub.blocker_user_id = $2 AND ub.blocked_user_id = $1))"
    " OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id"
    " WHERE (pr.user_id = $1 AND pb.user_id = $2) OR (pr.user_id = $2 AND pb.user_id = $1)))"
)

PROVIDER_NAME_SQL = "SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1"

PROVIDER_USER_SQL = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

PAIR_STATE_SQL = (
    "SELECT"
    " EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2) OR"
    " EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id"
    " WHERE pr.user_id = $1 AND pb.user_id = $2) AS mine,"
    " EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $2 AND blocked_user_id = $1) OR"
    " EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id"
    " WHERE pr.user_id = $2 AND pb.user_id = $1) AS theirs"
)

INSERT_USER_BLOCK = "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"

DELETE_USER_BLOCK = "DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2"

DELETE_PROVIDER_BLOCK = "DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2"
