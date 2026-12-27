OFFERING_THREAD = 'SELECT c.id, c.provider_id AS "providerId", pr.user_id AS "providerUserId", c.offering_id AS "offeringId", c.session_id AS "sessionId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1 AND c.kind = \'offering\' FOR UPDATE'

MEMBER_STATES = (
    'SELECT user_id AS "userId", left_at AS "leftAt", left_reason AS reason FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2::text[])'
)

ACTIVE_OTHERS = "SELECT m.user_id FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL"

ACTIVE_COUNT = "SELECT count(*)::int AS n FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.left_at IS NULL"

SEAT_OFFERING = (
    "INSERT INTO conversation_members (conversation_id, user_id, show_name, member_since)\n"
    "       SELECT $1, u.id, COALESCE((SELECT d.show_name FROM chat_first_join d\n"
    "         WHERE d.user_id = u.id AND d.kind = 'offering' AND d.source_id = $2), false), now()\n"
    "       FROM users u WHERE u.id = ANY($3::text[])\n"
    "       ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL, left_reason = NULL, left_by_sync = false, member_since = now()\n"
    "       WHERE conversation_members.left_at IS NOT NULL AND conversation_members.left_reason = 'removed'"
)

REMOVE_OFFERING_MEMBER = "UPDATE conversation_members SET left_at = now(), left_reason = 'removed', left_by_sync = false WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL"

EDIT_UPSERT = (
    "INSERT INTO chat_thread_member_edits (conversation_id, user_id, state, by_user_id) VALUES ($1, $2, $3, $4)\n"
    "       ON CONFLICT (conversation_id, user_id) DO UPDATE SET state = $3, by_user_id = $4, created_at = now()"
)

VIEWER_EDITS = (
    'SELECT e.conversation_id AS "threadId", e.state FROM chat_thread_member_edits e\n'
    "       JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE c.offering_id = $1 AND e.user_id = $2"
)

VIEWER_EDITS_ANY = (
    'SELECT e.conversation_id AS "threadId", e.state FROM chat_thread_member_edits e\n'
    "       JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE c.offering_id = ANY($1::text[]) AND e.user_id = $2"
)

EDITS_EXIST_ANY = (
    "SELECT 1 FROM chat_thread_member_edits e JOIN conversations c ON c.id = e.conversation_id\n       WHERE c.offering_id = ANY($1::text[]) LIMIT 1"
)

SERIES_MEMBER = "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL"

OFFERING_MEMBER = (
    "SELECT 1 FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id\n"
    "       WHERE c.offering_id = $1 AND m.user_id = $2 AND m.left_at IS NULL LIMIT 1"
)

APPLY_EDIT_LEAVES = (
    "UPDATE conversation_members m SET left_at = now(), left_reason = 'removed', left_by_sync = false\n"
    "       FROM chat_thread_member_edits e JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'removed'\n"
    "       AND c.offering_id = $1 AND m.left_at IS NULL"
)

APPLY_EDIT_LEAVES_ANY = (
    "UPDATE conversation_members m SET left_at = now(), left_reason = 'removed', left_by_sync = false\n"
    "       FROM chat_thread_member_edits e JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'removed'\n"
    "       AND c.offering_id = ANY($1::text[]) AND m.left_at IS NULL"
)

APPLY_EDIT_JOINS = (
    "UPDATE conversation_members m SET left_at = NULL, left_reason = NULL, left_by_sync = false\n"
    "       FROM chat_thread_member_edits e JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'added'\n"
    "       AND c.offering_id = $1 AND m.left_at IS NOT NULL AND m.left_reason IS DISTINCT FROM 'left'"
)

APPLY_EDIT_JOINS_ANY = (
    "UPDATE conversation_members m SET left_at = NULL, left_reason = NULL, left_by_sync = false\n"
    "       FROM chat_thread_member_edits e JOIN conversations c ON c.id = e.conversation_id\n"
    "       WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'added'\n"
    "       AND c.offering_id = ANY($1::text[]) AND m.left_at IS NOT NULL AND m.left_reason IS DISTINCT FROM 'left'"
)

APPLY_MEMBER_EDIT = (
    "UPDATE conversation_members m SET left_at = CASE WHEN e.state = 'removed' THEN now() ELSE NULL END,\n"
    "       left_reason = CASE WHEN e.state = 'removed' THEN 'removed' ELSE NULL END, left_by_sync = false\n"
    "       FROM chat_thread_member_edits e\n"
    "       WHERE e.conversation_id = $1 AND e.user_id = $2 AND e.conversation_id = m.conversation_id AND e.user_id = m.user_id\n"
    "       AND ((e.state = 'removed' AND m.left_at IS NULL) OR (e.state = 'added' AND m.left_at IS NOT NULL AND m.left_reason IS DISTINCT FROM 'left'))"
)
