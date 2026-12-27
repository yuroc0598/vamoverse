from app.domains.chat.repo.message_details import MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL
from app.domains.chat.repo.visibility import update_visible_sql

MESSAGE_IN_THREAD = (
    'SELECT m.id, m.kind, m.body, m.sender_user_id AS "senderUserId", m.created_at AS "createdAt",\n'
    '       m.quote_of AS "quoteOf", m.edited_at AS "editedAt", m.deleted_at AS "deletedAt"\n'
    "       FROM messages m WHERE m.id = $1 AND m.conversation_id = $2"
)

QUOTE_CANDIDATE = "SELECT id, kind, deleted_at FROM messages WHERE id = $1 AND conversation_id = $2"

UPDATE_BODY = "UPDATE messages SET body = $3, edited_at = now() WHERE id = $1 AND conversation_id = $2"

CLEAR_MENTIONS = "DELETE FROM chat_message_mentions WHERE message_id = $1"

CLEAR_SPANS = "DELETE FROM chat_message_mention_spans WHERE message_id = $1"

MENTIONS_OF = "SELECT mentioned_user_id FROM chat_message_mentions WHERE message_id = $1"

SPANS_OF = "SELECT mentioned_user_id, start_offset, end_offset FROM chat_message_mention_spans WHERE message_id = $1 ORDER BY ordinal"

SOFT_DELETE = (
    "UPDATE messages SET deleted_at = now(), body = 'Message deleted',\n"
    "       loc_lat = NULL, loc_lng = NULL, loc_label = NULL, contact_player_id = NULL, contact_provider_id = NULL\n"
    "       WHERE id = $1 AND conversation_id = $2"
)

CLEAR_REACTIONS = "DELETE FROM message_reactions WHERE message_id = $1"

CLEAR_PIN = "DELETE FROM chat_group_pins WHERE conversation_id = $1 AND message_id = $2"

UPSERT_REACTION = (
    "INSERT INTO message_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3)\n"
    "       ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = $3, created_at = now()"
)

DELETE_REACTION = "DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2"

REACTIONS_FOR = "SELECT message_id, emoji, user_id FROM message_reactions WHERE message_id = ANY($1::text[])"

QUOTES_FOR = (
    'SELECT m.id, m.body, m.deleted_at AS "deleted", m.sender_user_id AS "senderUserId",\n'
    '       COALESCE(sm.show_name, false) AS "showName", sm.alias, u.display_name AS name, u.username,\n'
    '       u.avatar_url AS "photoUrl", COALESCE(m.sender_user_id = $2, false) AS mine\n'
    "       FROM messages m LEFT JOIN users u ON u.id = m.sender_user_id\n"
    "       LEFT JOIN conversation_members sm ON sm.conversation_id = m.conversation_id AND sm.user_id = m.sender_user_id\n"
    "       WHERE m.id = ANY($1::text[])"
)


def single_sql() -> str:
    return (
        "SELECT "
        + MESSAGE_COLUMNS_SQL
        + "\n       "
        + MESSAGE_JOINS_SQL
        + "\n       WHERE m.id = $3 AND m.conversation_id = $1 AND "
        + update_visible_sql("m", "$2", "c", "pr")
    )
