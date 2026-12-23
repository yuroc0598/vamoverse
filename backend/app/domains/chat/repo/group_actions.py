from __future__ import annotations

from app.core.db import Db
from app.domains.chat.repo.notify_tier import muted_sql
from app.domains.chat.repo.threads import host_sql, past_part_sql

NEW_MESSAGE = """INSERT INTO messages (id, conversation_id, sender_user_id, body) VALUES ($1, $2, $3, $4)"""

MESSAGE_AT = """SELECT created_at::text AS at FROM messages WHERE id = $1"""

TOUCH_CONVERSATION = """UPDATE conversations SET last_message_at = now() WHERE id = $1"""

MARK_READ = """UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2"""

NEW_ANNOUNCEMENT = (
    """INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body, message_id, created_at) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)"""
)

NEW_ANNOUNCEMENT_PIN = """INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'announcement', $3, $4, $5, $6::timestamptz, $5)"""

NEW_MESSAGE_PIN = """INSERT INTO chat_group_pins (id, conversation_id, kind, message_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'message', $3, $4, $5, $6::timestamptz, $7) ON CONFLICT DO NOTHING RETURNING id"""

NEW_ANNOUNCEMENT_PIN_QUIET = """INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'announcement', $3, $4, $5, $6::timestamptz, $7) ON CONFLICT DO NOTHING RETURNING id"""

SENDER_OF = """SELECT m.alias, m.show_name AS "showName", u.avatar_url AS "photoUrl" FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = $1 AND m.user_id = $2"""


ANNOUNCE_RECIPIENTS_SQL = f"""SELECT m.user_id AS "userId", {host_sql("m.user_id")} AS host FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
       WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL AND NOT {muted_sql("m")}
         AND NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = m.user_id)"""


PAST_OF = past_part_sql()


TEXT_MESSAGE = """SELECT body, sender_user_id AS "authorId", created_at::text AS at FROM messages WHERE id = $1 AND conversation_id = $2 AND kind = 'text'"""

ANNOUNCEMENT_OF_MESSAGE = """SELECT id FROM chat_group_announcements WHERE message_id = $1 AND conversation_id = $2"""

EXISTING_PIN = """SELECT id FROM chat_group_pins WHERE conversation_id = $1 AND (message_id = $2 OR announcement_id = $3)"""

DELETE_PIN = """DELETE FROM chat_group_pins WHERE id = $1 AND conversation_id = $2 RETURNING id"""


async def ended(t: Db, conversation_id: str) -> bool:
    return bool((await t.query(f"SELECT {PAST_OF} AS past FROM conversations c WHERE c.id = $1", [conversation_id]))[0]["past"])
