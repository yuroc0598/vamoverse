from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.chat.repo.called_off import readable_sql, reads_sql, until_sql
from app.domains.chat.repo.notify_tier import arrival_eligible_sql, muted_sql
from app.domains.chat.repo.threads import host_sql
from app.domains.chat.repo.visibility import cohost_unread_sql, update_visible_sql
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OPEN_SQL

MESSAGE_COLUMNS_SQL = (
    'EXISTS (SELECT 1 FROM chat_message_mentions mmm WHERE mmm.message_id = m.id AND mmm.mentioned_user_id = $2) AS "mentionsMe", '
    'm.id, m.kind, m.body, m.audience, m.sender_user_id AS "senderUserId", m.created_at AS "createdAt", '
    'm.conversation_id AS "conversationId", '
    "COALESCE(m.sender_user_id = $2, false) AS mine,\n"
    f'       COALESCE({host_sql("m.sender_user_id")}, false) AS host, COALESCE(sm.show_name, false) AS "showName", '
    "sm.alias, u.display_name AS name, u.username,\n"
    '       u.avatar_url AS "photoUrl", m.system_kind AS "systemKind", m.update_kind AS "updateKind", '
    'm.title AS "updateTitle", m.sent_via AS "sentVia", m.subject_type AS "subjectType", m.subject_id AS "subjectId",\n'
    '       m.update_detail AS "updateDetail", m.loc_lat AS "locLat", m.loc_lng AS "locLng", m.loc_label AS "locLabel", '
    'm.contact_player_id AS "contactPlayerId", m.contact_provider_id AS "contactProviderId", '
    'm.quote_of AS "quoteOf", m.edited_at AS "editedAt", m.deleted_at AS "deletedAt", m.update_refs AS "updateRefs"'
)

MESSAGE_JOINS_SQL = (
    "FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    "       LEFT JOIN users u ON u.id = m.sender_user_id LEFT JOIN conversation_members sm ON sm.conversation_id = m.conversation_id AND sm.user_id = "
    "m.sender_user_id"
)

NEEDS_ACTION_LEGS_SQL = (
    "\n"
    "         (m.update_kind = 'invite' AND m.subject_type = 'booking' AND $1 <> pr.user_id"
    " AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.status = 'invited' AND b.booked_by_user_id = $1))\n"
    "         OR (m.update_kind = 'booking_moved' AND m.subject_type = 'booking'"
    " AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.moved_at IS NOT NULL AND b.move_answered_at IS NULL"
    f" AND b.status IN {OPEN_SQL} AND b.status <> 'invited' AND b.booked_by_user_id = $1))\n"
    "         OR (m.update_kind = 'payment_remind' AND m.subject_type = 'booking'"
    " AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.status IN ('held','confirmed','invited')"
    " AND b.payment_status NOT IN ('paid','paid_external','credit','waived','refunded') AND b.booked_by_user_id = $1))\n"
    "         OR (m.update_kind = 'payment_remind' AND m.subject_type = 'registration'"
    " AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.id = m.subject_id AND r.status IN ('held','confirmed')"
    " AND r.payment_status NOT IN ('paid','paid_external','credit','waived','refunded') AND r.booked_by_user_id = $1))\n"
    "         OR (m.update_kind = 'payment_sent' AND $1 = pr.user_id"
    " AND EXISTS (SELECT 1 FROM claim_checks cc WHERE (cc.booking_id = m.subject_id OR cc.registration_id = m.subject_id) AND cc.answered_at IS NULL))\n"
    "         OR (m.update_kind = 'payment_sent' AND m.subject_type = 'booking' AND $1 = pr.user_id"
    " AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id"
    " AND b.payment_status NOT IN ('paid', 'paid_external', 'credit', 'waived', 'refunded')))"
)

INVITE_BOOKING_STATUS = "SELECT status FROM bookings WHERE id = $1"

BOOKINGS_KIND = (
    "SELECT b.id, o.kind FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id WHERE b.id = ANY($1::text[])"
)

REGS_KIND = "SELECT r.id, e.kind FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($1::text[])"

LATEST_PAYMENT = "SELECT id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1"

LATEST_REFUND = "SELECT id FROM payment_refunds WHERE payment_id = $1 ORDER BY refunded_at DESC LIMIT 1"

MESSAGE_AUDIENCE = "SELECT audience FROM messages WHERE id = $1"
MESSAGE_REFS = "SELECT update_refs AS refs FROM messages WHERE id = $1"

INVITE_BOOKING_SESSION = "SELECT session_id AS id, status FROM bookings WHERE id = $1"

MOVED_UNANSWERED = (
    "SELECT (moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2) AND status <> 'invited') AS unanswered FROM bookings WHERE id = $1"
)

BOOKING_SESSION = "SELECT session_id AS id FROM bookings WHERE id = $1"
SESSION_KIND = "SELECT o.kind FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1"

REG_EVENT = 'SELECT event_id AS "eventId", option_id AS "optionId" FROM event_registrations WHERE id = $1'

EVENT_OF_DAY = "SELECT event_id AS id FROM event_days WHERE id = $1"

OWN_SIGNUP_ON_DAY = (
    "SELECT r.id FROM messages m JOIN event_registrations r ON r.booked_by_user_id = m.recipient_user_id"
    " JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = $2 AND d.event_id = r.event_id\n"
    f"     WHERE m.id = $1 AND d.id = ANY({reg_days_sql('r', 'o')})\n"
    "     ORDER BY r.created_at <= m.created_at DESC, r.status IN ('held','confirmed','offered') DESC,"
    " r.cancelled_at DESC NULLS LAST, r.created_at, r.id LIMIT 1"
)

CONTACT_PLAYERS = (
    'SELECT p.id, p.display_name AS name, u.username, p.user_id AS "userId", p.guardian_user_id AS guardian\n'
    "     FROM players p LEFT JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id) WHERE p.id = ANY($1::text[])"
)

COACHED_PLAYERS = "SELECT player_id AS id FROM clients WHERE provider_id = $1 AND player_id = ANY($2::text[])"

CONTACT_PROVIDERS = 'SELECT pr.id, u.display_name AS name, pr.slug, u.username, pr.user_id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ANY($1::text[])'

BLOCKED_ANY = (
    "SELECT blocked AS id FROM ("
    "SELECT CASE WHEN blocker_user_id = $1 THEN blocked_user_id ELSE blocker_user_id END AS blocked FROM user_blocks "
    "WHERE blocker_user_id = $1 AND blocked_user_id = ANY($2::text[]) OR blocked_user_id = $1 AND blocker_user_id = ANY($2::text[])"
    " UNION SELECT pb.user_id AS blocked FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id "
    "WHERE pr.user_id = $1 AND pb.user_id = ANY($2::text[]) OR pb.user_id = $1 AND pr.user_id = ANY($2::text[])"
    ") s"
)

VIEWER_BOOKINGS = (
    "SELECT DISTINCT ON (b.session_id) b.session_id AS sid, b.id FROM bookings b LEFT JOIN players p ON p.id = b.player_id\n"
    "       WHERE b.session_id = ANY($1::text[]) AND b.status = ANY($3)\n"
    "         AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)\n"
    "       ORDER BY b.session_id, b.created_at, b.id"
)


CLAIM_LIVE_SQL = (
    "SELECT 1 AS one WHERE EXISTS (\n"
    "           SELECT 1 FROM claim_checks cc\n"
    "           LEFT JOIN bookings b ON b.id = cc.booking_id\n"
    "           LEFT JOIN event_registrations r ON r.id = cc.registration_id\n"
    "           WHERE (cc.booking_id = $1 OR cc.registration_id = $1) AND cc.answered_at IS NULL\n"
    f"             AND (b.id IS NULL OR b.status = ANY($2)) AND (r.id IS NULL OR r.status IN {REG_OPEN_SQL}))\n"
    "          OR EXISTS (SELECT 1 FROM bookings b WHERE b.id = $1 AND b.status = ANY($2)"
    " AND b.payment_status NOT IN ('paid', 'paid_external', 'credit', 'waived', 'refunded'))"
)


def latest_sql(table: str, col: str, order: str) -> str:
    return f"SELECT id FROM {table} WHERE {col} = $1 ORDER BY {order} DESC LIMIT 1"


NEEDS_ACTION_SQL = (
    "SELECT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id"
    " LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    f"       WHERE m.conversation_id = $2 AND m.kind = 'update' AND {update_visible_sql('m', '$1', 'c', 'pr')} AND ({NEEDS_ACTION_LEGS_SQL})) AS action"
)


PHOTO_TILE_MEMBERS_SQL = (
    'SELECT m.conversation_id AS "conversationId", '
    f'{host_sql("u.id")} AS host, m.show_name AS "showName", u.avatar_url AS "photoUrl"\n'
    "     FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL\n"
    "       JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    "     WHERE m.conversation_id = ANY($1::text[]) AND m.left_at IS NULL AND m.user_id <> $2\n"
    "       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = u.id)"
    " OR (b.blocker_user_id = u.id AND b.blocked_user_id = $2))\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr2 ON pr2.id = pb.provider_id WHERE (pr2.user_id = $2 AND pb.user_id = u.id)"
    " OR (pr2.user_id = u.id AND pb.user_id = $2))\n"
    f"     ORDER BY m.conversation_id, {host_sql('u.id')} DESC, "
    "CASE WHEN c.kind = 'adult_group' THEN md5($2 || m.conversation_id || u.id) END, m.joined_at, u.id"
)


PREVIEWS_SQL = (
    'SELECT DISTINCT ON (m.conversation_id) m.conversation_id AS "threadId", m.body\n'
    "     FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    f"     WHERE m.conversation_id = ANY($1::text[]) AND m.kind = 'text' AND {update_visible_sql('m', '$2::text', 'c', 'pr')}\n"
    "     ORDER BY m.conversation_id, m.created_at DESC, m.id DESC"
)


UNREAD_SQL = (
    "SELECT COALESCE(sum(GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = cm.conversation_id"
    " AND ((m.kind = 'text' AND m.sender_user_id <> $1)\n"
    f"         OR (m.kind = 'update' AND {readable_sql('m', 'cm', 'c', 'pr')}))\n"
    f"         AND {until_sql('m', 'cm')} AND {cohost_unread_sql('m', '$1')}\n"
    f"         AND {arrival_eligible_sql('m', 'cm')} AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int,"
    " CASE WHEN cm.marked_unread THEN 1 ELSE 0 END)), 0)::int AS n\n"
    "     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id"
    " LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN sessions ss ON ss.id = c.session_id\n"
    f"     WHERE cm.user_id = $1 AND {reads_sql('cm')} AND c.archived_at IS NULL AND NOT {muted_sql('cm')}"
    " AND NOT (c.kind = 'offering' AND c.session_id IS NOT NULL AND ss.status = 'cancelled')"
)


VIEWER_REGS_SQL = (
    f"SELECT r.event_id AS eid, r.id, {reg_days_sql('r', 'o')} AS days FROM event_registrations r\n"
    "       JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id\n"
    "       WHERE r.event_id = ANY($1::text[]) AND r.status IN ('held','confirmed','waitlisted','offered')\n"
    "         AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)\n"
    "       ORDER BY r.event_id, r.created_at, r.id"
)
