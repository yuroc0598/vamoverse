from app.domains.chat.repo.threads import host_sql

LABEL_CONVO = 'SELECT kind, provider_id AS "providerId" FROM conversations WHERE id = $1'

LABEL_SPANS = (
    'SELECT s.message_id AS "messageId", m.body, s.mentioned_user_id AS "userId", s.start_offset AS start, s.end_offset AS "end"\n'
    "     FROM chat_message_mention_spans s JOIN messages m ON m.id = s.message_id AND m.conversation_id = s.conversation_id\n"
    "     WHERE s.conversation_id = $1 AND s.message_id = ANY($2::text[]) AND m.kind = 'text' ORDER BY s.message_id, s.ordinal"
)

VIEWER_ACTIVE = (
    "SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.user_id = $2 AND "
    "m.left_at IS NULL"
)


PEOPLE_SQL = (
    'SELECT u.id AS "userId", u.display_name AS name, COALESCE(' + host_sql("u.id") + ', false) AS host, m.show_name AS "showName", m.alias\n'
    "     FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL"
    " JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    "     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND u.id = ANY($2::text[])"
)
