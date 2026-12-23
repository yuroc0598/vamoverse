from app.domains.chat.repo.message_details import NEEDS_ACTION_LEGS_SQL
from app.domains.chat.repo.notify_tier import arrival_eligible_sql, mute_choice_sql, mute_until_sql, muted_sql, notify_tier_sql
from app.domains.chat.repo.threads import SHOWN_SQL, host_sql
from app.domains.chat.repo.visibility import update_visible_sql

SYNCED_THREADS = (
    "SELECT DISTINCT c.id, c.kind FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE\n"
    "       (c.kind = 'offering' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.offering_id = c.offering_id AND b.booked_by_user_id = "
    "$1)))\n"
    "       OR (c.kind = 'event' AND (EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $1 AND h.status = 'accepted')\n"
    "         OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = c.event_id AND r.booked_by_user_id = $1)))\n"
    "       OR (c.kind = 'group' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id\n"
    "         WHERE gm.group_id = c.group_id AND (p.user_id = $1 OR p.guardian_user_id = $1))))"
)

NEXT_SESSIONS = (
    'SELECT DISTINCT ON (s.offering_id) s.offering_id AS "offeringId", s.id FROM sessions s\n'
    "     WHERE s.offering_id = ANY($1::text[]) AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz ORDER BY s.offering_id, s.starts_at"
)

NEXT_DAYS = (
    'SELECT DISTINCT ON (d.event_id) d.event_id AS "eventId", d.id FROM event_days d\n'
    "     WHERE d.event_id = ANY($1::text[]) AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz ORDER BY d.event_id, d.starts_at"
)

PREVIEW_SPAN_THREADS = (
    "SELECT DISTINCT s.conversation_id AS id FROM chat_message_mention_spans s\n"
    "     WHERE s.conversation_id = ANY($1::text[]) AND s.message_id = ANY($2::text[])"
)

BLOCK_PAIRS = (
    'SELECT CASE WHEN ub.blocker_user_id = $1 THEN ub.blocked_user_id ELSE ub.blocker_user_id END AS "other",\n'
    "       BOOL_OR(ub.blocker_user_id = $1) AS mine, BOOL_OR(ub.blocked_user_id = $1) AS theirs\n"
    "     FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = ANY($2::text[]))\n"
    "     OR (ub.blocked_user_id = $1 AND ub.blocker_user_id = ANY($2::text[])) GROUP BY 1"
)

COACH_BLOCKS = (
    "SELECT pb.provider_id AS provider, pb.user_id AS family FROM provider_blocks pb\n"
    "     WHERE pb.provider_id = ANY($1::text[]) AND pb.user_id = ANY($2::text[])"
)

CROSS_BLOCKS = (
    'SELECT o AS "other" FROM UNNEST($2::text[]) AS o WHERE EXISTS (\n'
    "       SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id\n"
    "       WHERE (pr.user_id = $1 AND pb.user_id = o) OR (pr.user_id = o AND pb.user_id = $1))"
)


def list_threads_sql(past: str, archived: str) -> str:
    return (
        'SELECT c.id, c.kind, c.provider_id AS "providerId", c.title, c.mode, c.offering_id AS "offeringId", c.event_id AS "eventId",'
        ' c.session_id AS "sessionId", c.direct_user_id AS "directUserId", c.pair_user_a AS "pairUserA", c.pair_user_b AS "pairUserB",\n'
        '       ss.starts_at AS "sessionStartsAt", ss.ends_at AS "sessionEndsAt", so.timezone AS "sessionTimezone",\n'
        '       lm.at AS "lastMessageAt", lm.text AS "lastMessage", COALESCE(lm.mine, false) AS "lastMessageMine",'
        ' lm."lastMessageId" AS "lastMessageId", lm."lastMessageKind" AS "lastMessageKind", '
        f'{host_sql("cm.user_id")} AS "viewerHost",\n'
        "       CASE c.kind WHEN 'pair' THEN ou.id WHEN 'direct' THEN CASE WHEN $1 = pr.user_id THEN du.id ELSE pu.id END END AS \"peerId\",\n"
        '       pu.display_name AS "coachName", du.display_name AS "directName", pr.user_id AS "providerUserId", ou.display_name AS "otherName",\n'
        '       pu.username AS "coachUsername", du.username AS "directUsername", ou.username AS "otherUsername",\n'
        '       pu.avatar_url AS "coachPhoto", du.avatar_url AS "directPhoto", ou.avatar_url AS "otherPhoto",\n'
        f'       {muted_sql("cm")} AS muted, cm.pinned_at AS "pinnedAt", {notify_tier_sql("cm")} AS "notifyTier",'
        f' {mute_until_sql("cm")} AS "muteUntil", {mute_choice_sql("cm")} AS "muteChoice", {past} AS past,\n'
        "       GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = c.id"
        " AND ((m.kind = 'text' AND m.sender_user_id <> $1)"
        f" OR (m.kind = 'update' AND {update_visible_sql('m', 'cm.user_id', 'c', 'pr')}))\n"
        f"          AND {arrival_eligible_sql('m', 'cm')} AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int,"
        " CASE WHEN cm.marked_unread THEN 1 ELSE 0 END) AS unread,\n"
        "       EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.kind = 'update'"
        f" AND {update_visible_sql('m', 'cm.user_id', 'c', 'pr')} AND (\n"
        f"         {NEEDS_ACTION_LEGS_SQL}\n"
        '       )) AS "needsAction"\n'
        "     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id\n"
        "     LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN users pu ON pu.id = pr.user_id LEFT JOIN users du ON du.id = c.direct_user_id\n"
        "     LEFT JOIN sessions ss ON ss.id = c.session_id LEFT JOIN offerings so ON so.id = ss.offering_id\n"
        "     LEFT JOIN users ou ON c.kind = 'pair' AND ou.id = CASE WHEN c.pair_user_a = $1 THEN c.pair_user_b ELSE c.pair_user_a END\n"
        '     LEFT JOIN LATERAL (SELECT m.id AS "lastMessageId", m.kind AS "lastMessageKind",'
        " CASE WHEN m.kind = 'update' THEN m.title ELSE m.body END AS text, m.created_at AS at, (m.kind = 'text' AND m.sender_user_id = $1) AS mine\n"
        f"       FROM messages m WHERE m.conversation_id = c.id AND {update_visible_sql('m', 'cm.user_id', 'c', 'pr')}"
        " ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true\n"
        f"     WHERE cm.user_id = $1 AND cm.left_at IS NULL AND {archived}"
        " AND (c.kind NOT IN ('direct', 'pair') OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id"
        f" AND {update_visible_sql('m', 'cm.user_id', 'c', 'pr')}))\n"
        f"       AND {SHOWN_SQL}\n"
        "     ORDER BY cm.pin_rank ASC NULLS LAST, lm.at DESC NULLS LAST, c.created_at DESC, c.id"
    )
