DIRECT_THREAD = (
    'SELECT c.id, pr.user_id AS "providerUserId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id\n'
    "       WHERE c.kind = 'direct' AND c.provider_id = $1 AND c.direct_user_id = $2"
)

PAIR_THREAD = (
    'SELECT c.id, pr.user_id AS "providerUserId" FROM conversations c, providers pr\n'
    "       WHERE c.kind = 'pair' AND pr.id = $1 AND ((c.pair_user_a = pr.user_id AND c.pair_user_b = $2) OR (c.pair_user_a = $2 AND c.pair_user_b = pr.user_id))"
)

PAIR_THREAD_LAST_USED = (
    'SELECT c.id, pr.user_id AS "providerUserId", c.last_message_at AS "lastMessageAt" FROM conversations c, providers pr\n'
    "       WHERE c.kind = 'pair' AND pr.id = $1 AND ((c.pair_user_a = pr.user_id AND c.pair_user_b = $2) OR (c.pair_user_a = $2 AND c.pair_user_b = pr.user_id))\n"
    "       ORDER BY c.last_message_at DESC NULLS LAST"
)

COHOST_DIRECTS = (
    'SELECT c.id, pr.user_id AS "providerUserId", c.direct_user_id AS "otherUserId", c.last_message_at AS "lastMessageAt"\n'
    "       FROM conversations c JOIN providers pr ON pr.id = c.provider_id\n"
    "       WHERE c.kind = 'direct' AND ((c.provider_id = $1 AND c.direct_user_id = $2) OR (c.provider_id = $3 AND c.direct_user_id = $4))"
)

COHOST_BLOCKED = (
    "SELECT 1 FROM provider_blocks WHERE (provider_id = $1 AND user_id = $2) OR (provider_id = $3 AND user_id = $4)\n"
    "       UNION ALL SELECT 1 FROM user_blocks WHERE (blocker_user_id = $4 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $4)"
)

DIRECT_BLOCKED = (
    "SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2\n"
    "       UNION ALL SELECT 1 FROM user_blocks WHERE (blocker_user_id = $3 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $3)"
)

GROUP_ROW = 'SELECT c.id, pr.user_id AS "providerUserId", c.kind FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1'

MEMBER_DIRECT = "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL"

MEMBER_AUDIENCE = (
    "SELECT 1 FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id JOIN providers pr ON pr.id = c.provider_id\n"
    "     WHERE cm.conversation_id = $1 AND cm.left_at IS NULL AND (cm.user_id = pr.user_id) = ($2 = 'coach')\n"
    "       AND (cm.user_id = pr.user_id OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = "
    "cm.user_id)) LIMIT 1"
)

REACHABLE = (
    "SELECT 1 FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id JOIN providers pr ON pr.id = c.provider_id\n"
    "     WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cm.user_id <> pr.user_id\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = cm.user_id)\n"
    "       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = cm.user_id) OR "
    "(ub.blocker_user_id = cm.user_id AND ub.blocked_user_id = pr.user_id))\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks rb JOIN providers rp ON rp.id = rb.provider_id WHERE rp.user_id = cm.user_id AND rb.user_id = "
    "pr.user_id)"
)

INSERT_UPDATE = (
    "INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id, update_refs, update_detail)\n"
    "     VALUES ($1, $2, $3, 'update', $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)\n"
    "     ON CONFLICT (conversation_id, event_key, audience, COALESCE(recipient_user_id, '')) WHERE kind = 'update' DO NOTHING RETURNING id"
)
