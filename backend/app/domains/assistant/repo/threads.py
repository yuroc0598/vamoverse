ACTIVE_THREAD_SQL = (
    'SELECT m.thread_id AS "threadId", (SELECT count(*) FROM assistant_messages x WHERE x.thread_id = m.thread_id)::int AS messages\n'
    "     FROM assistant_messages m JOIN users u ON u.id = m.user_id\n"
    "     WHERE m.user_id = $1 AND m.created_at > now() - make_interval(hours => $2)\n"
    "       AND (u.assistant_reset_at IS NULL OR m.created_at > u.assistant_reset_at)\n"
    "     ORDER BY m.created_at DESC, m.id DESC LIMIT 1"
)

HISTORY_SQL = "SELECT role, content FROM assistant_messages WHERE user_id = $1 AND thread_id = $2 ORDER BY created_at, id"

APPEND_SQL = "INSERT INTO assistant_messages (id, user_id, thread_id, role, content) VALUES ($1, $2, $3, $4, $5::jsonb)"

PROVIDER_TZ_SQL = "SELECT timezone AS tz FROM providers WHERE id = $1"

SAVE_UPDATE_SQL = "UPDATE assistant_pending_actions SET actions = actions || $2::jsonb WHERE id = $1"

SAVE_INSERT_SQL = (
    "INSERT INTO assistant_pending_actions (id, user_id, thread_id, actions, expires_at) VALUES ($1, $2, $3, $4::jsonb, now() + make_interval(mins => $5))"
)

DROP_SQL = "UPDATE assistant_pending_actions SET consumed_at = now() WHERE user_id = $1 AND thread_id = $2 AND consumed_at IS NULL RETURNING id"

CLAIM_SQL = (
    "UPDATE assistant_pending_actions SET consumed_at = now()\n"
    "     WHERE id = $1 AND user_id = $2 AND consumed_at IS NULL AND expires_at > now()\n"
    '     RETURNING thread_id AS "threadId", actions'
)

OPEN_SQL = (
    "SELECT id, actions FROM assistant_pending_actions WHERE user_id = $1 AND thread_id = $2 "
    "AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id DESC LIMIT 1"
)

RESET_ACTIONS_SQL = "UPDATE assistant_pending_actions SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL"

RESET_USER_SQL = "UPDATE users SET assistant_reset_at = clock_timestamp() WHERE id = $1"
