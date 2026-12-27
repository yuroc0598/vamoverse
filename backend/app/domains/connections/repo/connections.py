PERSON_JSON = (
    "json_build_object('userId', u.id, 'name', u.display_name, 'username', u.username, 'photoUrl', u.avatar_url,"
    " 'role', CASE WHEN pr.offers_coaching AND pr.offers_hitting THEN 'both' WHEN pr.offers_coaching THEN 'coach'"
    " WHEN pr.offers_hitting THEN 'hitter' ELSE 'player' END,"
    " 'city', CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END)"
)

IS_CONNECTED_SQL = "SELECT 1 FROM connections WHERE user_a = $1 AND user_b = $2"

INSERT_CONNECTION_SQL = "INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING user_a"

ACCEPT_REQUESTS_SQL = (
    "UPDATE connection_requests SET status = 'accepted', decided_at = now()"
    " WHERE status = 'pending' AND LEAST(from_user_id, to_user_id) = $1 AND GREATEST(from_user_id, to_user_id) = $2"
)

REQUEST_HIDES_SQL = "NOT EXISTS (SELECT 1 FROM connection_request_hides h WHERE h.request_id = r.id AND h.user_id = $1)"

COACH_ADULT_SQL = "SELECT pr.user_id AS coach, COALESCE(p.guardian_user_id, p.user_id) AS adult FROM providers pr, players p WHERE pr.id = $1 AND p.id = $2"

CONNECTED_PLAYER_SQL = (
    "SELECT pr.user_id AS coach, COALESCE(p.guardian_user_id, p.user_id) AS adult, u.display_name AS name"
    " FROM providers pr, players p JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)"
    " WHERE pr.id = $1 AND p.id = $2 AND p.removed_at IS NULL"
)

CONNECTION_STATES_SQL = (
    "SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS other, 'connected' AS state FROM connections"
    " WHERE (user_a = $1 AND user_b = ANY($2)) OR (user_b = $1 AND user_a = ANY($2))"
    " UNION ALL"
    " SELECT to_user_id, 'sent' FROM connection_requests"
    " WHERE from_user_id = $1 AND to_user_id = ANY($2) AND status IN ('pending', 'declined') AND created_at > $3::timestamptz"
    " UNION ALL"
    " SELECT from_user_id, 'received' FROM connection_requests WHERE to_user_id = $1 AND from_user_id = ANY($2)"
    " AND status = 'pending' AND created_at > $3::timestamptz"
    " UNION ALL"
    " SELECT followed_user_id, 'sent' FROM follows WHERE follower_user_id = $1 AND followed_user_id = ANY($2)"
    " UNION ALL"
    " SELECT follower_user_id, 'received' FROM follows WHERE followed_user_id = $1 AND follower_user_id = ANY($2)"
)

OPEN_REQUEST_SQL = (
    "SELECT id, from_user_id = $1 AS mine FROM connection_requests"
    " WHERE ((from_user_id = $1 AND to_user_id = $2 AND status IN ('pending', 'declined'))"
    " OR (from_user_id = $2 AND to_user_id = $1 AND status = 'pending')) AND created_at > $3::timestamptz"
    " ORDER BY created_at DESC, id DESC LIMIT 1"
)

TARGET_USER_SQL = "SELECT display_name AS name FROM users WHERE id = $1 AND onboarded_at IS NOT NULL"

EXPIRE_REQUESTS_SQL = (
    "UPDATE connection_requests SET status = 'expired', decided_at = now()"
    " WHERE status = 'pending' AND NOT created_at > $3::timestamptz AND LEAST(from_user_id, to_user_id) = $1 AND GREATEST(from_user_id, to_user_id) = $2"
)

INSERT_REQUEST_SQL = "INSERT INTO connection_requests (id, from_user_id, to_user_id, note) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id"

_INCOMING_WHERE = "r.id = $1 AND r.to_user_id = $2 AND r.status = 'pending' AND r.created_at > $3::timestamptz"

PENDING_SENDER_SQL = f"SELECT r.from_user_id AS sender FROM connection_requests r WHERE {_INCOMING_WHERE}"

INCOMING_ONE_SQL = (
    'SELECT r.id, r.from_user_id AS "fromUserId", u.display_name AS "fromName"'
    f" FROM connection_requests r JOIN users u ON u.id = r.from_user_id WHERE {_INCOMING_WHERE} FOR UPDATE OF r"
)

ACCEPT_ONE_SQL = "UPDATE connection_requests SET status = 'accepted', decided_at = now() WHERE id = $1"

DECLINE_ONE_SQL = "UPDATE connection_requests SET status = 'declined', decided_at = now() WHERE id = $1"

THREAD_MESSAGES_SQL = "SELECT 1 FROM messages WHERE conversation_id = $1"

INSERT_CONNECTED_MESSAGE_SQL = "INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ($1, $2, $3, 'system', 'connected')"

TOUCH_CONVERSATION_SQL = "UPDATE conversations SET last_message_at = now() WHERE id = $1"

INSERT_REPORT_SQL = "INSERT INTO message_reports (id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4)"

INCOMING_REQUESTS_SQL = (
    f'SELECT r.id AS "requestId", {PERSON_JSON} AS person, r.note, r.created_at AS "sentAt"'
    " FROM connection_requests r JOIN users u ON u.id = r.from_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    f" WHERE r.to_user_id = $1 AND r.status = 'pending' AND r.created_at > $2::timestamptz AND {REQUEST_HIDES_SQL}"
    " AND NOT EXISTS (SELECT 1 FROM user_blocks ub"
    " WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1))"
    " ORDER BY r.created_at DESC, r.id DESC"
)

OUTGOING_REQUESTS_SQL = (
    f'SELECT r.id AS "requestId", {PERSON_JSON} AS person, r.created_at AS "sentAt"'
    " FROM connection_requests r JOIN users u ON u.id = r.to_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    f" WHERE r.from_user_id = $1 AND r.status IN ('pending', 'declined') AND r.created_at > $2::timestamptz AND {REQUEST_HIDES_SQL}"
    " ORDER BY r.created_at DESC, r.id DESC"
)

PAST_INVITATIONS_SQL = (
    f'SELECT r.id AS "requestId", {PERSON_JSON} AS person, r.note, r.status, \'incoming\' AS direction, r.decided_at AS "decidedAt"'
    " FROM connection_requests r JOIN users u ON u.id = r.from_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    f" WHERE r.to_user_id = $1 AND r.status IN ('accepted', 'declined') AND {REQUEST_HIDES_SQL}"
    " UNION ALL"
    f' SELECT r.id AS "requestId", {PERSON_JSON} AS person, r.note, r.status, \'outgoing\' AS direction, r.decided_at AS "decidedAt"'
    " FROM connection_requests r JOIN users u ON u.id = r.to_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    f" WHERE r.from_user_id = $1 AND r.status = 'accepted' AND {REQUEST_HIDES_SQL}"
    ' ORDER BY "decidedAt" DESC, "requestId" DESC'
)

REQUEST_PARTY_SQL = "SELECT 1 FROM connection_requests WHERE id = $1 AND (from_user_id = $2 OR to_user_id = $2)"

HIDE_INVITATION_SQL = "INSERT INTO connection_request_hides (request_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"

ADULT_SELF_SQL = (
    "SELECT u.share_code AS code FROM users u WHERE u.id = $1 AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL"
)

QR_TARGET_SQL = (
    'SELECT u.display_name AS name, u.avatar_url AS "photoUrl" FROM users u'
    " WHERE u.id = $2 AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL"
    " AND EXISTS (SELECT 1 FROM users v WHERE v.id = $1 AND v.adult_confirmed_at IS NOT NULL AND v.onboarded_at IS NOT NULL"
    " AND v.deleted_at IS NULL AND v.phone IS NOT NULL AND v.phone_verified_at IS NOT NULL)"
)

LOCK_USERS_SQL = "SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR NO KEY UPDATE"
