from datetime import datetime

from app.domains.accounts.repo.photo_policy import photo_user_ok_part
from app.domains.chat.repo.message_details import MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL
from app.domains.chat.repo.threads import past_part_sql
from app.domains.chat.repo.visibility import update_visible_sql

ANNOUNCED_MESSAGES = "SELECT message_id AS id FROM chat_group_announcements WHERE conversation_id = $1 AND message_id = ANY($2::text[])"

SPAN_NAMES = "SELECT id, display_name AS name FROM users WHERE id = ANY($1::text[])"

PEER_KIDS = (
    'SELECT p.id, p.display_name AS name, p.birth_date AS "birthDate", p.birth_year AS "birthYear" FROM players p JOIN clients c ON c.player_id = p.id\n'
    "     WHERE p.guardian_user_id = $1 AND c.provider_id = $2 AND p.removed_at IS NULL\n"
    "     GROUP BY p.id, p.display_name, p.birth_date, p.birth_year ORDER BY COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
)

OTHER_USER = 'SELECT id, display_name AS name, username, avatar_url AS "photoUrl" FROM users WHERE id = $1'

THREAD_PINNED = 'SELECT pinned_at AS "pinnedAt" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2'

DIRECT_FAMILIES = "SELECT id, direct_user_id AS \"directUserId\" FROM conversations WHERE id = ANY($1) AND kind = 'direct'"

PAIR_REPORT = "SELECT 1 FROM message_reports WHERE reporter_user_id = $1 AND reported_user_id = $2"

MARK_READ = "UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE conversation_id = $1 AND user_id = $2"

MARK_READ_THROUGH = (
    "UPDATE conversation_members cm SET last_read_at = GREATEST(COALESCE(cm.last_read_at, 'epoch'), m.created_at), marked_unread = false "
    "FROM messages m WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND m.id = $3 AND m.conversation_id = $1 RETURNING cm.user_id"
)

DIRECT_FALLBACK_MEMBER = (
    "SELECT user_id AS id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 AND user_id <> $3 AND left_at IS NULL ORDER BY user_id LIMIT 1"
)


AUTHORIZED_SQL = f"SELECT u.id FROM users u WHERE u.id = ANY($2::text[]) AND {photo_user_ok_part('$1')}"


def extra_sql(at: datetime | None) -> str:
    return (
        'SELECT du.display_name AS "directName", '
        + (past_part_sql() if at is None else past_part_sql("COALESCE($2::timestamptz, now())"))
        + " AS past FROM conversations c LEFT JOIN users du ON du.id = c.direct_user_id WHERE c.id = $1"
    )


PEER_SQL = f"SELECT 1 FROM users u WHERE u.id = $2 AND {photo_user_ok_part('$1')}"


def message_page_sql(older: bool) -> str:
    after = " AND (m.created_at, m.id) < ($3::timestamptz, $4)" if older else ""
    limit = "$5" if older else "$3"
    return (
        'SELECT m.created_at::text AS "place", '
        + MESSAGE_COLUMNS_SQL
        + "\n       "
        + MESSAGE_JOINS_SQL
        + "\n       WHERE m.conversation_id = $1 AND "
        + update_visible_sql("m", "$2", "c", "pr", left=True)
        + " AND NOT EXISTS (SELECT 1 FROM conversation_members gone WHERE gone.conversation_id = $1 AND gone.user_id = $2 AND gone.left_at < m.created_at)"
        + after
        + " ORDER BY m.created_at DESC, m.id DESC LIMIT "
        + limit
    )
