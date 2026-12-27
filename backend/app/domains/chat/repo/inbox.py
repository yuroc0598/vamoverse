from app.domains.chat.repo.called_off import readable_sql, reads_sql, stays_history_sql, until_sql
from app.domains.chat.repo.class_mode import date_chat_archived_sql
from app.domains.chat.repo.message_details import NEEDS_ACTION_LEGS_SQL
from app.domains.chat.repo.notify_tier import arrival_eligible_sql, mute_choice_sql, mute_until_sql, muted_sql, notify_tier_sql
from app.domains.chat.repo.threads import IN_GROUP, OPEN_REG, SHOWN_SQL, host_sql, upcoming_booking, upcoming_reg
from app.domains.chat.repo.visibility import cohost_unread_sql

_SYNCED_BODY = (
    "SELECT c.id, c.kind, c.offering_id, c.session_id, c.event_id, c.group_id, c.provider_id FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE\n"
    "       (c.kind = 'offering' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.offering_id = c.offering_id AND b.booked_by_user_id = "
    "$1)))\n"
    "       OR (c.kind = 'event' AND (EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $1 AND h.status = 'accepted')\n"
    "         OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = c.event_id AND r.booked_by_user_id = $1)))\n"
    "       OR (c.kind = 'group' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id\n"
    "         WHERE gm.group_id = c.group_id AND (p.user_id = $1 OR p.guardian_user_id = $1))))"
)

STALE_THREADS = (
    "WITH syn AS (" + _SYNCED_BODY + "),\n"
    "qual AS (\n"
    "  SELECT s.id AS cid, pr.user_id AS u, '-infinity'::timestamptz AS since FROM syn s JOIN providers pr ON pr.id = s.provider_id\n"
    "  UNION ALL\n"
    "  SELECT s.id, b.booked_by_user_id, max(b.created_at) FROM syn s JOIN bookings b ON b.offering_id = s.offering_id"
    " AND (s.session_id IS NULL OR b.session_id = s.session_id) JOIN sessions s2 ON s2.id = b.session_id\n"
    f"   WHERE s.kind = 'offering' AND {IN_GROUP.replace(' s.', ' s2.')} AND (EXISTS (SELECT 1 FROM clients cl"
    " WHERE cl.player_id = b.player_id AND cl.provider_id = s.provider_id AND cl.status = 'active')"
    f" OR {upcoming_booking('$2').replace(' s.', ' s2.').replace(' s,', ' s2,')}) GROUP BY s.id, b.booked_by_user_id\n"
    "  UNION ALL\n"
    "  SELECT s.id, h.user_id, '-infinity'::timestamptz FROM syn s JOIN event_hosts h ON h.event_id = s.event_id\n"
    "   WHERE s.kind = 'event' AND h.status = 'accepted' AND h.user_id IS NOT NULL\n"
    "  UNION ALL\n"
    "  SELECT s.id, r.booked_by_user_id, max(r.created_at) FROM syn s"
    " JOIN event_registrations r ON r.event_id = s.event_id JOIN events e ON e.id = s.event_id\n"
    f"   WHERE s.kind = 'event' AND {OPEN_REG} AND (EXISTS (SELECT 1 FROM clients cl"
    " WHERE cl.player_id = r.player_id AND cl.provider_id = e.creator_provider_id AND cl.status = 'active')"
    f" OR {upcoming_reg('$2')} OR e.status = 'cancelled') GROUP BY s.id, r.booked_by_user_id\n"
    "  UNION ALL\n"
    "  SELECT s.id, COALESCE(p.user_id, p.guardian_user_id), max(gm.added_at) FROM syn s"
    " JOIN student_group_members gm ON gm.group_id = s.group_id JOIN players p ON p.id = gm.player_id\n"
    "   WHERE s.kind = 'group' AND (EXISTS (SELECT 1 FROM clients cl"
    " WHERE cl.player_id = p.id AND cl.provider_id = s.provider_id AND cl.status = 'active')"
    " OR EXISTS (SELECT 1 FROM bookings b JOIN sessions s3 ON s3.id = b.session_id"
    f" WHERE b.player_id = p.id AND b.provider_id = s.provider_id AND {upcoming_booking('$2').replace(' s.', ' s3.')})) GROUP BY s.id, 2\n"
    "),\n"
    "need AS (\n"
    "  SELECT m.conversation_id AS cid FROM conversation_members m WHERE m.left_at IS NULL AND EXISTS (SELECT 1 FROM syn s WHERE s.id = m.conversation_id)\n"
    "   AND NOT EXISTS (SELECT 1 FROM qual q WHERE q.cid = m.conversation_id AND q.u = m.user_id)\n"
    "   AND NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'added')\n"
    "  UNION\n"
    "  SELECT q.cid FROM qual q WHERE q.u IS NOT NULL\n"
    "   AND NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = q.cid AND m.user_id = q.u)\n"
    "   AND NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = q.cid AND e.user_id = q.u AND e.state = 'removed')\n"
    "  UNION\n"
    "  SELECT m.conversation_id FROM conversation_members m JOIN qual q ON q.cid = m.conversation_id AND q.u = m.user_id\n"
    f"   WHERE m.left_at IS NOT NULL AND (m.left_by_sync OR q.since > m.left_at) AND NOT {stays_history_sql('m')}\n"
    "   AND NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = m.conversation_id AND e.user_id = m.user_id AND e.state = 'removed')\n"
    ")\n"
    "SELECT DISTINCT s.id, s.kind FROM need n JOIN syn s ON s.id = n.cid"
)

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


PER_DATE = "(c.kind = 'offering' AND c.session_id IS NOT NULL)"

SERIES_ID = "(SELECT s.id FROM conversations s WHERE s.offering_id = c.offering_id AND s.kind = 'offering' AND s.session_id IS NULL LIMIT 1)"

HIDDEN_SQL = (
    f"(NOT {PER_DATE} OR (NOT EXISTS (SELECT 1 FROM chat_thread_removed_sessions rs WHERE rs.user_id = $1 AND rs.session_id = c.session_id"
    f" AND rs.conversation_id IN (c.id, {SERIES_ID}))"
    " AND NOT EXISTS (SELECT 1 FROM chat_thread_removed_dates rd WHERE rd.user_id = $1"
    f" AND rd.date = ((ss.starts_at AT TIME ZONE so.timezone)::date)::text AND rd.conversation_id IN (c.id, {SERIES_ID}))))"
)

UNREPLIED_SQL = (
    "NOT EXISTS (SELECT 1 FROM coach_broadcast_deliveries d JOIN coach_broadcasts b ON b.id = d.broadcast_id"
    " WHERE d.thread_id = c.id AND b.sender_user_id = $1 AND b.mode = 'private' AND b.deleted_at IS NULL AND d.message_id IS NOT NULL"
    " AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.id <> d.message_id))"
)


def archived_row_sql(now: str) -> str:
    return f"(({PER_DATE} AND {date_chat_archived_sql('ss', 'so', now)}) OR ({PER_DATE} AND ss.status = 'cancelled'))"


def list_archived_sql(now: str, include_archived: bool) -> str:
    if include_archived:
        return f"(c.archived_at IS NULL OR {PER_DATE})"
    return f"((c.archived_at IS NULL AND NOT {PER_DATE}) OR ({PER_DATE} AND NOT {date_chat_archived_sql('ss', 'so', now)}))"


def general_chats_sql(offerings: str) -> str:
    return f"(c.kind = 'offering' AND c.session_id IS NULL AND c.offering_id = ANY({offerings}::text[]))"


def list_threads_sql(past: str, archived: str, unread_archived: str, shown: str = SHOWN_SQL) -> str:
    return (
        'SELECT c.id, c.kind, c.provider_id AS "providerId", c.title, c.mode, c.offering_id AS "offeringId", c.event_id AS "eventId",'
        ' c.session_id AS "sessionId", c.direct_user_id AS "directUserId", c.pair_user_a AS "pairUserA", c.pair_user_b AS "pairUserB",\n'
        '       ss.starts_at AS "sessionStartsAt", ss.ends_at AS "sessionEndsAt", so.timezone AS "sessionTimezone",\n'
        '       COALESCE(lm.at, c.last_message_at) AS "lastMessageAt", lm.text AS "lastMessage", COALESCE(lm.mine, false) AS "lastMessageMine",'
        ' lm."lastMessageId" AS "lastMessageId", lm."lastMessageKind" AS "lastMessageKind", lm."lastUpdateKind" AS "lastUpdateKind", '
        ' lm."lastSubjectId" AS "lastSubjectId",'
        ' lm."lastSenderId" AS "lastSenderId", lm."lastSenderHost" AS "lastSenderHost", lm."lastSenderShow" AS "lastSenderShow",'
        ' lm."lastSenderAlias" AS "lastSenderAlias", lm."lastSenderName" AS "lastSenderName", '
        f'{host_sql("cm.user_id")} AS "viewerHost", cm.left_at IS NOT NULL AS ended,\n'
        "       CASE c.kind WHEN 'pair' THEN ou.id WHEN 'direct' THEN CASE WHEN $1 = pr.user_id THEN du.id ELSE pu.id END END AS \"peerId\",\n"
        '       pu.display_name AS "coachName", du.display_name AS "directName", pr.user_id AS "providerUserId", ou.display_name AS "otherName",\n'
        '       pu.username AS "coachUsername", du.username AS "directUsername", ou.username AS "otherUsername",\n'
        '       pu.avatar_url AS "coachPhoto", du.avatar_url AS "directPhoto", ou.avatar_url AS "otherPhoto",\n'
        f'       {muted_sql("cm")} AS muted, cm.pinned_at AS "pinnedAt", {notify_tier_sql("cm")} AS "notifyTier",'
        f' {mute_until_sql("cm")} AS "muteUntil", {mute_choice_sql("cm")} AS "muteChoice", {past} AS past,\n'
        f"       CASE WHEN {unread_archived} THEN 0 ELSE GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = c.id"
        " AND ((m.kind = 'text' AND m.sender_user_id <> $1)"
        f" OR (m.kind = 'update' AND {readable_sql('m', 'cm', 'c', 'pr')}))\n"
        f" AND {until_sql('m', 'cm')} AND {cohost_unread_sql('m', '$1')}\n"
        f"          AND {arrival_eligible_sql('m', 'cm')} AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int,"
        " CASE WHEN cm.marked_unread THEN 1 ELSE 0 END) END AS unread,\n"
        "       EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.kind = 'update'"
        f" AND {readable_sql('m', 'cm', 'c', 'pr')} AND (\n"
        f"         {NEEDS_ACTION_LEGS_SQL}\n"
        '       )) AS "needsAction"\n'
        "     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id\n"
        "     LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN users pu ON pu.id = pr.user_id LEFT JOIN users du ON du.id = c.direct_user_id\n"
        "     LEFT JOIN sessions ss ON ss.id = c.session_id LEFT JOIN offerings so ON so.id = ss.offering_id\n"
        "     LEFT JOIN users ou ON c.kind = 'pair' AND ou.id = CASE WHEN c.pair_user_a = $1 THEN c.pair_user_b ELSE c.pair_user_a END\n"
        '     LEFT JOIN LATERAL (SELECT m.id AS "lastMessageId", m.kind AS "lastMessageKind", m.update_kind AS "lastUpdateKind",'
        ' m.subject_id AS "lastSubjectId",'
        " CASE WHEN m.kind = 'update'"
        " THEN (CASE WHEN c.kind = 'offering' AND c.session_id IS NULL THEN 'Update: ' ELSE '' END) || m.body"
        " WHEN m.system_kind = 'chat_mode' THEN REPLACE(m.body, '{coach}', CASE WHEN m.sender_user_id = $1 THEN 'You'"
        " WHEN su.display_name IS NOT NULL THEN split_part(su.display_name, ' ', 1) ELSE 'Someone' END)"
        " ELSE m.body END AS text, m.created_at AS at, (m.kind = 'text' AND m.sender_user_id = $1) AS mine,\n"
        f' m.sender_user_id AS "lastSenderId", COALESCE({host_sql("m.sender_user_id")}, false) AS "lastSenderHost",'
        ' sm.show_name AS "lastSenderShow", sm.alias AS "lastSenderAlias", su.display_name AS "lastSenderName"\n'
        f"       FROM messages m LEFT JOIN conversation_members sm ON sm.conversation_id = c.id AND sm.user_id = m.sender_user_id LEFT JOIN users su ON su.id = m.sender_user_id WHERE m.conversation_id = c.id AND {readable_sql('m', 'cm', 'c', 'pr')}"
        " ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true\n"
        f"     WHERE cm.user_id = $1 AND {reads_sql('cm')} AND {archived}"
        " AND (c.kind NOT IN ('direct', 'pair') OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id"
        f" AND {readable_sql('m', 'cm', 'c', 'pr')}))\n"
        f"       AND {shown} AND {HIDDEN_SQL} AND {UNREPLIED_SQL}\n"
        "     ORDER BY cm.pin_rank ASC NULLS LAST, COALESCE(lm.at, c.last_message_at) DESC NULLS LAST, c.created_at DESC, c.id"
    )
