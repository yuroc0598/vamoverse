from app.domains.chat.repo.threads import host_sql

REMOVED_NAME = (
    "SELECT COALESCE((SELECT p.display_name FROM clients c JOIN players p ON p.id = c.player_id\n"
    "        WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY p.display_name LIMIT 1),\n"
    "       (SELECT display_name FROM users WHERE id = $2)) AS name"
)

HIDDEN_PEERS = (
    "SELECT u.id FROM users u WHERE u.id = ANY($1::text[]) AND (u.deleted_at IS NOT NULL\n"
    "       OR EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND "
    "b.blocked_user_id = $2))\n"
    "       OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id WHERE (pr.user_id = $2 AND pb.user_id = u.id)"
    " OR (pr.user_id = u.id AND pb.user_id = $2)))"
)

FAMILY_PLAYERS = (
    'SELECT p.id AS "playerId", p.display_name AS name FROM clients c JOIN players p ON p.id = c.player_id\n'
    "     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) AND p.removed_at IS NULL AND (NOT $3 OR c.status = 'active')\n"
    "     ORDER BY p.guardian_user_id IS NOT NULL, COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
)

PROFILE_PROVIDERS = (
    'SELECT p.user_id AS "userId", p.slug FROM providers p JOIN users u ON u.id = p.user_id WHERE p.user_id = ANY($1::text[]) AND u.deleted_at IS NULL'
)

VIEWER_PROVIDER = "SELECT id FROM providers WHERE user_id = $1"

PROFILE_PEOPLE = (
    'SELECT DISTINCT ON (p.user_id) p.user_id AS "userId", p.id AS "playerId" FROM players p JOIN clients c ON c.player_id = p.id\n'
    "       WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND p.guardian_user_id IS NULL AND p.user_id = ANY($2::text[])\n"
    "         AND NOT EXISTS (SELECT 1 FROM users du WHERE du.id = p.user_id AND du.deleted_at IS NOT NULL) ORDER BY p.user_id, p.id"
)

BLOCKED_ACCOUNT_IDS = (
    "SELECT blocked AS id FROM ("
    "SELECT CASE WHEN blocker_user_id = $1 THEN blocked_user_id ELSE blocker_user_id END AS blocked FROM user_blocks "
    "WHERE blocker_user_id = $1 AND blocked_user_id = ANY($2::text[]) OR blocked_user_id = $1 AND blocker_user_id = ANY($2::text[])"
    " UNION SELECT pb.user_id AS blocked FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id "
    "WHERE pr.user_id = $1 AND pb.user_id = ANY($2::text[]) OR pb.user_id = $1 AND pr.user_id = ANY($2::text[])"
    ") s"
)

GONE_ACCOUNT_IDS = "SELECT id FROM users WHERE id = ANY($1::text[]) AND deleted_at IS NOT NULL"

LEAVE_BOOKER = (
    "SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN conversations c ON c.id = $1\n"
    "       WHERE b.offering_id = c.offering_id AND (c.session_id IS NULL OR b.session_id = c.session_id) AND b.booked_by_user_id = $2\n"
    "         AND b.status IN ('confirmed','invited','requested') AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz"
)

LEAVE_BOOKER_EVENT = (
    "SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $1 AND r.booked_by_user_id = $2\n"
    "         AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status = 'published'\n"
    "         AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $3::timestamptz"
)

SET_SHOW_NAME = "UPDATE conversation_members SET show_name = $3 WHERE conversation_id = $1 AND user_id = $2"

LEAVE_THREAD = "UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2"

PROVIDER_ROW = "SELECT id FROM providers WHERE user_id = $1"

GUARDIAN_KIDS = (
    'SELECT DISTINCT ON (p.guardian_user_id) p.guardian_user_id AS "guardianUserId", p.id AS "playerId" FROM players p JOIN clients c ON c.player_id = '
    "p.id\n"
    "           WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND p.guardian_user_id = ANY($2::text[])\n"
    "             AND NOT EXISTS (SELECT 1 FROM users du WHERE du.id = p.guardian_user_id AND du.deleted_at IS NOT NULL) ORDER BY p.guardian_user_id, "
    "p.id"
)

MEMBER_BLOCKED = (
    'SELECT DISTINCT x.id AS "userId" FROM unnest($2::text[]) AS x(id)\n'
    "       WHERE EXISTS (SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = x.id) OR (blocker_user_id = x.id AND "
    "blocked_user_id = $1))\n"
    "          OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id\n"
    "            WHERE (pr.user_id = $1 AND pb.user_id = x.id) OR (pr.user_id = x.id AND pb.user_id = $1))"
)


MEMBER_ROWS_SQL = (
    'SELECT u.id AS "userId", u.display_name AS name, u.username, '
    f'{host_sql("u.id")} AS host, m.show_name AS "showName", m.alias, u.avatar_url AS "photoUrl"\n'
    "     FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id"
    " LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    "     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND (c.kind <> 'adult_group' OR u.deleted_at IS NULL)"
    f" ORDER BY {host_sql('u.id')} DESC, m.joined_at, u.id"
)


def parent_warning_sql(sql: str) -> str:
    return f"SELECT 1 FROM ({sql}) q WHERE q.u = $2 LIMIT 1"


def source_players_sql(where: str) -> str:
    return (
        'SELECT p.id AS "playerId", p.display_name AS name FROM players p\n'
        f"    WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND {where} ORDER BY COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
    )


KIDS_OF_FAMILY_ANY = (
    'SELECT p.id AS "playerId", p.display_name AS name, p.guardian_user_id AS guardian FROM clients c JOIN players p ON p.id = c.player_id\n'
    "     WHERE c.provider_id = $1 AND p.guardian_user_id = ANY($2::text[]) AND p.removed_at IS NULL\n"
    "     ORDER BY p.guardian_user_id, COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
)


def kids_in_class_sql(where: str) -> str:
    return (
        'SELECT p.id AS "playerId", p.display_name AS name, p.guardian_user_id AS guardian FROM players p\n'
        f"    WHERE p.guardian_user_id = ANY($1::text[]) AND p.removed_at IS NULL AND {where}"
        " ORDER BY p.guardian_user_id, COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
    )
