SET_MUTED = (
    "UPDATE conversation_members SET muted_at = CASE WHEN $3 THEN now() END, mute_until = NULL, mute_choice = NULL, notify_tier = CASE WHEN $3 THEN "
    "'all' ELSE notify_tier END\n"
    "     WHERE conversation_id = $1 AND user_id = $2"
)

SET_NOTIFY_TIER = (
    "UPDATE conversation_members SET notify_tier = $3, muted_at = NULL, mute_until = NULL, mute_choice = NULL WHERE conversation_id = $1 AND user_id = $2"
)

SET_MUTE_ALWAYS = (
    "UPDATE conversation_members SET notify_tier = 'all', muted_at = now(), mute_until = NULL, mute_choice = NULL WHERE conversation_id = $1 AND user_id = $2"
)

SET_MUTE_UNTIL = (
    "UPDATE conversation_members SET notify_tier = 'all', muted_at = NULL, mute_until = now() + $3::interval, mute_choice = $4 WHERE conversation_id = "
    "$1 AND user_id = $2"
)

SET_UNREAD = (
    "UPDATE conversation_members SET marked_unread = $3, last_read_at = CASE WHEN $3 THEN last_read_at ELSE now() END WHERE conversation_id = $1 AND "
    "user_id = $2"
)

PIN_SET = (
    "UPDATE conversation_members SET pinned_at = clock_timestamp(),\n"
    "      pin_rank = (SELECT COALESCE(MAX(pin_rank), 0) + 1 FROM conversation_members WHERE user_id = $2)\n"
    "    WHERE conversation_id = $1 AND user_id = $2"
)

PIN_CLEAR = "UPDATE conversation_members SET pinned_at = NULL, pin_rank = NULL WHERE conversation_id = $1 AND user_id = $2"

SELF_PIN_RANK = "SELECT pin_rank AS rank FROM conversation_members WHERE conversation_id = $1 AND user_id = $2"

PINNED_LIST = (
    "SELECT conversation_id AS id, pin_rank AS rank FROM conversation_members WHERE user_id = $1 AND pin_rank IS NOT NULL ORDER BY pin_rank ASC, "
    "conversation_id"
)

SET_RANK = "UPDATE conversation_members SET pin_rank = $3 WHERE conversation_id = $1 AND user_id = $2"

HIDE_THREAD = (
    "UPDATE conversation_members SET hidden_at = clock_timestamp(), marked_unread = false, last_read_at = now() WHERE user_id = $2"
    " AND (conversation_id = $1 OR conversation_id IN (SELECT d.id FROM conversations g"
    " JOIN conversations d ON d.offering_id = g.offering_id AND d.kind = 'offering' AND d.session_id IS NOT NULL"
    " WHERE g.id = $1 AND g.kind = 'offering' AND g.session_id IS NULL))"
)

SET_MODE = "UPDATE conversations SET mode = $2 WHERE id = $1"
