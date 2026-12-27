TAUGHT_ACCOUNTS = (
    'SELECT DISTINCT COALESCE(p.guardian_user_id, p.user_id) AS "userId"\n'
    "       FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)\n"
    "       WHERE c.provider_id = $1 AND p.removed_at IS NULL AND u.deleted_at IS NULL AND COALESCE(p.guardian_user_id, p.user_id) IS NOT NULL"
)

ACCOUNT_CHILDREN = (
    'SELECT p.guardian_user_id AS "userId", p.id AS "playerId", p.display_name AS name\n'
    "       FROM clients c JOIN players p ON p.id = c.player_id\n"
    "       WHERE c.provider_id = $1 AND p.removed_at IS NULL AND p.guardian_user_id IS NOT NULL\n"
    "       ORDER BY p.display_name, p.id"
)

ACCOUNT_ACTIVE = (
    'SELECT DISTINCT b.booked_by_user_id AS "userId" FROM bookings b JOIN sessions s ON s.id = b.session_id\n'
    "       WHERE b.provider_id = $1 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz\n"
    "       UNION\n"
    '       SELECT DISTINCT r.booked_by_user_id AS "userId" FROM event_registrations r JOIN events e ON e.id = r.event_id\n'
    "       JOIN event_options o ON o.id = r.option_id\n"
    "       WHERE e.creator_provider_id = $1 AND r.status = 'confirmed' AND e.status IN ('draft', 'published')\n"
    "       AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled'\n"
    "         AND d.ends_at > $2::timestamptz AND d.id = ANY(COALESCE(r.day_ids, o.day_ids)))"
)

ACCOUNT_PHOTOS = 'SELECT u.id AS "userId", u.avatar_url AS "photoUrl" FROM users u WHERE u.id = ANY($1::text[])'

PAIR_FLAGS = (
    'SELECT u AS "userId",\n'
    "       EXISTS (SELECT 1 FROM connections WHERE user_a = LEAST($1, u) AND user_b = GREATEST($1, u)) AS connected,\n"
    "       (EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = u) OR\n"
    "        EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id\n"
    '                WHERE pr.user_id = $1 AND pb.user_id = u)) AS "blockedByMe",\n'
    "       (EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = u AND blocked_user_id = $1) OR\n"
    "        EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id\n"
    '                WHERE pr.user_id = u AND pb.user_id = $1)) AS "blockedByThem"\n'
    "       FROM UNNEST($2::text[]) AS u"
)

INSERT_BROADCAST = "INSERT INTO coach_broadcasts (id, provider_id, sender_user_id, body, mode, thread_id) VALUES ($1, $2, $3, $4, $5, $6)"

BROADCAST_BY_ID = (
    'SELECT id, provider_id AS "providerId", sender_user_id AS "senderUserId", body, mode, thread_id AS "threadId",\n'
    '       created_at AS "createdAt", edited_at AS "editedAt", deleted_at AS "deletedAt"\n'
    "       FROM coach_broadcasts WHERE id = $1"
)

BROADCASTS_BY_PROVIDER = (
    'SELECT b.id, b.body, b.mode, b.thread_id AS "threadId", b.created_at AS "createdAt",\n'
    '       b.edited_at AS "editedAt", b.deleted_at IS NOT NULL AS deleted,\n'
    "       count(*) FILTER (WHERE d.state = 'sent')::int AS sent,\n"
    "       count(*) FILTER (WHERE d.state = 'failed')::int AS failed,\n"
    "       count(*) FILTER (WHERE d.state = 'gone')::int AS gone,\n"
    "       count(*) FILTER (WHERE d.state = 'sent' AND m.deleted_at IS NULL\n"
    "         AND (b.deleted_at IS NOT NULL OR (b.edited_at IS NOT NULL AND m.body IS DISTINCT FROM b.body)))::int AS late\n"
    "       FROM coach_broadcasts b LEFT JOIN coach_broadcast_deliveries d ON d.broadcast_id = b.id\n"
    "       LEFT JOIN messages m ON m.id = d.message_id\n"
    "       WHERE b.provider_id = $1 GROUP BY b.id ORDER BY b.created_at DESC, b.id DESC"
)

SET_BROADCAST_BODY = "UPDATE coach_broadcasts SET body = $2, edited_at = now() WHERE id = $1"

SET_BROADCAST_DELETED = "UPDATE coach_broadcasts SET deleted_at = now() WHERE id = $1"

INSERT_DELIVERY = (
    "INSERT INTO coach_broadcast_deliveries (broadcast_id, user_id, thread_id, message_id, state)"
    " VALUES ($1, $2, $3, $4, $5)\n"
    "       ON CONFLICT (broadcast_id, user_id) DO UPDATE SET thread_id = $3, message_id = $4, state = $5"
)

DELIVERIES_OF = (
    'SELECT d.thread_id AS "threadId", d.message_id AS "messageId", d.user_id AS "userId", d.state,\n'
    '       m.body AS "messageBody", m.deleted_at AS "messageDeletedAt"\n'
    "       FROM coach_broadcast_deliveries d LEFT JOIN messages m ON m.id = d.message_id\n"
    "       WHERE d.broadcast_id = $1 ORDER BY d.user_id"
)

UPDATE_DELIVERY_MESSAGE = "UPDATE coach_broadcast_deliveries SET message_id = $3, state = $4 WHERE broadcast_id = $1 AND user_id = $2"

UPDATE_DELIVERY_STATE = "UPDATE coach_broadcast_deliveries SET state = $3 WHERE broadcast_id = $1 AND user_id = $2"

LOOKUP_BY_MESSAGE = (
    'SELECT b.id AS "broadcastId", b.mode, b.deleted_at IS NOT NULL AS deleted, b.body,\n'
    '       m.body AS "messageBody", m.deleted_at AS "messageDeletedAt"\n'
    "       FROM coach_broadcast_deliveries d JOIN coach_broadcasts b ON b.id = d.broadcast_id\n"
    "       LEFT JOIN messages m ON m.id = d.message_id\n"
    "       WHERE d.message_id = $1 AND d.thread_id = $2 LIMIT 1"
)

GROUP_DELIVERIES_OF_MESSAGE = (
    'SELECT d.broadcast_id AS "broadcastId", d.user_id AS "userId"\n'
    "       FROM coach_broadcast_deliveries d JOIN coach_broadcasts b ON b.id = d.broadcast_id\n"
    "       WHERE d.message_id = $1 AND d.thread_id = $2 AND b.mode = 'group'"
)

COPY_BODY = "UPDATE messages SET body = $3, edited_at = now() WHERE id = $1 AND conversation_id = $2"

COPY_CLEAR_MENTIONS = "DELETE FROM chat_message_mentions WHERE message_id = $1"

COPY_CLEAR_SPANS = "DELETE FROM chat_message_mention_spans WHERE message_id = $1"

COPY_DELETE = (
    "UPDATE messages SET deleted_at = now(), body = 'Message deleted',\n"
    "       loc_lat = NULL, loc_lng = NULL, loc_label = NULL, contact_player_id = NULL, contact_provider_id = NULL\n"
    "       WHERE id = $1 AND conversation_id = $2"
)

COPY_CLEAR_REACTIONS = "DELETE FROM message_reactions WHERE message_id = $1"

COPY_CLEAR_PIN = "DELETE FROM chat_group_pins WHERE conversation_id = $1 AND message_id = $2"
