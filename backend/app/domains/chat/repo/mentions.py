MENTIONABLE_USERS = (
    'SELECT m.user_id AS "userId" FROM conversation_members m\n'
    "     JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL\n"
    "     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2\n"
    "       AND EXISTS (SELECT 1 FROM conversation_members sm JOIN users su ON su.id = sm.user_id AND su.deleted_at IS NULL\n"
    "         WHERE sm.conversation_id = $1 AND sm.user_id = $2 AND sm.left_at IS NULL)\n"
    "       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = m.user_id)"
    " OR (b.blocker_user_id = m.user_id AND b.blocked_user_id = $2))\n"
    "       AND ($3::text IS NULL OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = $3 AND vb.user_id = m.user_id))\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb2 JOIN providers sp ON sp.id = vb2.provider_id\n"
    "         WHERE (sp.user_id = m.user_id AND vb2.user_id = $2) OR (sp.user_id = $2 AND vb2.user_id = m.user_id))\n"
    "     ORDER BY m.user_id"
)
