from app.domains.chat.repo.notify_tier import muted_sql, notify_tier_sql
from app.domains.chat.repo.threads import host_sql

BLOCK_PAIR = (
    "SELECT EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2) AS mine,\n"
    "       EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $2 AND blocked_user_id = $1) AS theirs"
)

CONTACT_PLAYER = "SELECT display_name AS name, guardian_user_id IS NOT NULL AS junior FROM players WHERE id = $1"

CONTACT_PROVIDER = "SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"

INSERT_MESSAGE = (
    "INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, loc_lat, loc_lng, loc_label, contact_player_id, contact_provider_id, quote_of)\n"
    "       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)"
)

QUOTE_CANDIDATE = "SELECT id, kind, deleted_at FROM messages WHERE id = $1 AND conversation_id = $2"

INSERT_MENTION = "INSERT INTO chat_message_mentions (message_id, conversation_id, mentioned_user_id) VALUES ($1, $2, $3)"

INSERT_SPAN = (
    "INSERT INTO chat_message_mention_spans (message_id, ordinal, conversation_id, mentioned_user_id, start_offset, end_offset) VALUES ($1, $2, $3, $4, $5, $6)"
)

TOUCH_CONVO = "UPDATE conversations SET last_message_at = now() WHERE id = $1"

TOUCH_READER = "UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2"

ME_ROW = (
    'SELECT m.alias, m.show_name AS "showName", u.avatar_url AS "photoUrl" FROM conversation_members m JOIN users u ON u.id = m.user_id\n'
    "       WHERE m.conversation_id = $1 AND m.user_id = $2"
)

EMAILED_RECENTLY = "SELECT 1 FROM notifications WHERE user_id = $1 AND link = $2 AND email_status <> 'skipped' AND created_at > now() - interval '10 minutes'"


RECIPIENTS_SQL = (
    'SELECT m.user_id AS "userId", '
    f"{host_sql('m.user_id')} AS host, {notify_tier_sql('m')} AS tier FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id\n"
    f"       LEFT JOIN providers pr ON pr.id = c.provider_id WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL AND NOT "
    f"{muted_sql('m')}"
)

PROVIDER_OFFERS = "SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1"

REPORTED_EXISTS = "SELECT 1 FROM message_reports WHERE reporter_user_id = $1 AND reported_user_id = $2"
