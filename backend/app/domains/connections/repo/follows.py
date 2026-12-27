PERSON_JSON = (
    "json_build_object('userId', u.id, 'name', u.display_name, 'username', u.username, 'photoUrl', u.avatar_url,"
    " 'role', CASE WHEN pr.offers_coaching AND pr.offers_hitting THEN 'both' WHEN pr.offers_coaching THEN 'coach'"
    " WHEN pr.offers_hitting THEN 'hitter' ELSE 'player' END,"
    " 'city', CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END)"
)

LOCK_PAIR = "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))"

PAIR_STATE_SQL = (
    "SELECT"
    " EXISTS (SELECT 1 FROM follows WHERE follower_user_id = $1 AND followed_user_id = $2) AS a_follows,"
    " EXISTS (SELECT 1 FROM follows WHERE follower_user_id = $2 AND followed_user_id = $1) AS b_follows,"
    " EXISTS (SELECT 1 FROM connections WHERE user_a = $3 AND user_b = $4) AS connected,"
    " COALESCE((SELECT CASE WHEN $1 = user_a THEN a_count ELSE b_count END FROM pair_message_counts"
    " WHERE user_a = $3 AND user_b = $4), 0) AS a_count,"
    " COALESCE((SELECT CASE WHEN $2 = user_a THEN a_count ELSE b_count END FROM pair_message_counts"
    " WHERE user_a = $3 AND user_b = $4), 0) AS b_count"
)

INSERT_FOLLOW_SQL = "INSERT INTO follows (follower_user_id, followed_user_id, source) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

DELETE_FOLLOW_SQL = "DELETE FROM follows WHERE follower_user_id = $1 AND followed_user_id = $2"

DELETE_CONNECTION_SQL = "DELETE FROM connections WHERE user_a = $1 AND user_b = $2"

ENSURE_QUOTA_SQL = "INSERT INTO pair_message_counts (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING"

QUOTA_ROW_SQL = "SELECT a_count, b_count FROM pair_message_counts WHERE user_a = $1 AND user_b = $2 FOR UPDATE"

ZERO_COUNTS_SQL = "UPDATE pair_message_counts SET a_count = 0, b_count = 0, updated_at = now() WHERE user_a = $1 AND user_b = $2"

BUMP_QUOTA_SQL = "UPDATE pair_message_counts SET {col} = {col} + 1, updated_at = now() WHERE user_a = $1 AND user_b = $2"

COMING_BOOKING_SQL = (
    "SELECT 1 FROM bookings b"
    " JOIN sessions s ON s.id = b.session_id"
    " JOIN players p ON p.id = b.player_id"
    " JOIN providers pr ON pr.id = b.provider_id"
    " WHERE s.status = 'scheduled' AND s.starts_at > $3::timestamptz AND p.removed_at IS NULL"
    " AND b.status IN ('confirmed', 'held')"
    " AND LEAST(pr.user_id, COALESCE(p.guardian_user_id, p.user_id)) = $1"
    " AND GREATEST(pr.user_id, COALESCE(p.guardian_user_id, p.user_id)) = $2"
    " UNION ALL "
    "SELECT 1 FROM event_registrations r"
    " JOIN events e ON e.id = r.event_id"
    " JOIN players p ON p.id = r.player_id"
    " JOIN providers pr ON pr.id = e.creator_provider_id"
    " WHERE e.status IN ('draft', 'published') AND p.removed_at IS NULL"
    " AND r.status IN ('confirmed', 'held')"
    " AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > $3::timestamptz)"
    " AND LEAST(pr.user_id, COALESCE(p.guardian_user_id, p.user_id)) = $1"
    " AND GREATEST(pr.user_id, COALESCE(p.guardian_user_id, p.user_id)) = $2 LIMIT 1"
)

FOLLOWING_LIST_SQL = (
    f"SELECT {PERSON_JSON} AS person,"
    " EXISTS (SELECT 1 FROM connections WHERE user_a = LEAST($1, u.id) AND user_b = GREATEST($1, u.id)) AS connected"
    " FROM follows f JOIN users u ON u.id = f.followed_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    " WHERE f.follower_user_id = $1 ORDER BY u.display_name, u.id"
)

FOLLOWERS_LIST_SQL = (
    f"SELECT {PERSON_JSON} AS person,"
    " NOT EXISTS (SELECT 1 FROM follows WHERE follower_user_id = $1 AND followed_user_id = u.id) AS follow_back,"
    " (f.created_at > COALESCE((SELECT followers_seen_at FROM users WHERE id = $1), '-infinity'::timestamptz)) AS is_new,"
    " EXISTS (SELECT 1 FROM connections WHERE user_a = LEAST($1, u.id) AND user_b = GREATEST($1, u.id)) AS connected"
    " FROM follows f JOIN users u ON u.id = f.follower_user_id LEFT JOIN providers pr ON pr.user_id = u.id"
    " WHERE f.followed_user_id = $1 ORDER BY is_new DESC, CASE WHEN f.created_at > COALESCE((SELECT followers_seen_at FROM users WHERE id = $1), '-infinity'::timestamptz) THEN f.created_at END DESC NULLS LAST, follow_back DESC, u.display_name, u.id"
)

CONNECTED_LIST_SQL = (
    f"SELECT {PERSON_JSON} AS person"
    " FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END"
    " LEFT JOIN providers pr ON pr.user_id = u.id"
    " WHERE c.user_a = $1 OR c.user_b = $1 ORDER BY u.display_name, u.id"
)

FOLLOW_COUNTS_SQL = (
    "SELECT"
    " (SELECT COUNT(*) FROM follows WHERE follower_user_id = $1) AS following,"
    " (SELECT COUNT(*) FROM follows WHERE followed_user_id = $1) AS followers,"
    " (SELECT COUNT(*) FROM connections WHERE user_a = $1 OR user_b = $1) AS connected,"
    " (SELECT COUNT(*) FROM follows WHERE followed_user_id = $1"
    " AND created_at > COALESCE((SELECT followers_seen_at FROM users WHERE id = $1), '-infinity'::timestamptz)) AS new_followers"
)

MARK_FOLLOWERS_SEEN_SQL = "UPDATE users SET followers_seen_at = now() WHERE id = $1"

ONBOARDED_ADULT_SQL = (
    "SELECT display_name AS name FROM users WHERE id = $1 AND onboarded_at IS NOT NULL AND adult_confirmed_at IS NOT NULL AND deleted_at IS NULL"
)
