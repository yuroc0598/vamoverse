from app.domains.chat.repo.notify_tier import arrival_eligible_sql
from app.domains.chat.repo.visibility import update_visible_sql
from app.domains.schedule.repo.places import SESSION_PLACE


def household(n: int) -> str:
    return f"(b.booked_by_user_id = ${n} OR p.user_id = ${n} OR p.guardian_user_id = ${n})"


NEXT_SESSION = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1"

NEXT_DAY = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1"

REMOVED_DATES = "SELECT date FROM chat_thread_removed_dates WHERE conversation_id = $1 AND user_id = $2"

REMOVED_DATES_ANY = "SELECT conversation_id AS cid, date FROM chat_thread_removed_dates WHERE conversation_id = ANY($1::text[]) AND user_id = $2"

REMOVED_SESSIONS_ANY = "SELECT conversation_id AS cid, session_id FROM chat_thread_removed_sessions WHERE conversation_id = ANY($1::text[]) AND user_id = $2"

OFFERING_SESSION_CHECK = "SELECT 1 FROM sessions WHERE id = $1 AND offering_id = $2"

OFFERING_DATES = (
    "SELECT (s.starts_at AT TIME ZONE o.timezone)::date AS day, (s.starts_at AT TIME ZONE o.timezone)::date::text AS date,"
    ' s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,\n'
    '         s.id AS "sessionId",\n'
    "         (SELECT c2.id FROM conversations c2 WHERE c2.session_id = s.id AND c2.kind = 'offering') AS \"threadId\",\n"
    "         EXISTS (SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id\n"
    "           WHERE b.session_id = s.id AND b.status IN ('confirmed', 'attended', 'no_show')\n"
    "           AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)) AS booked\n"
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       WHERE s.offering_id = $1 AND s.status = 'scheduled'\n"
    "       ORDER BY s.starts_at, s.id"
)

OFFERING_DATES_ANY = (
    'SELECT s.offering_id AS "offeringId", (s.starts_at AT TIME ZONE o.timezone)::date AS day,'
    " (s.starts_at AT TIME ZONE o.timezone)::date::text AS date,"
    ' s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,\n'
    '         s.id AS "sessionId",\n'
    "         (SELECT c2.id FROM conversations c2 WHERE c2.session_id = s.id AND c2.kind = 'offering') AS \"threadId\",\n"
    "         EXISTS (SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id\n"
    "           WHERE b.session_id = s.id AND b.status IN ('confirmed', 'attended', 'no_show')\n"
    "           AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)) AS booked\n"
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       WHERE s.offering_id = ANY($1::text[]) AND s.status = 'scheduled'\n"
    "       ORDER BY s.offering_id, s.starts_at, s.id"
)

DATE_MEMBERS = "SELECT conversation_id AS id FROM conversation_members WHERE conversation_id = ANY($1::text[]) AND user_id = $2 AND left_at IS NULL"

EVENT_DATES = (
    'SELECT (d.starts_at AT TIME ZONE e.timezone)::date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, d.id AS "dayId"\n'
    "       FROM event_days d JOIN events e ON e.id = d.event_id\n"
    "       WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.starts_at > $2::timestamptz\n"
    "       ORDER BY d.starts_at, d.id"
)

DIRECT_FALLBACK_MEMBER = (
    "SELECT user_id AS id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 AND user_id <> $3 AND left_at IS NULL ORDER BY user_id LIMIT 1"
)

EVENT_DAY_ROWS = (
    'SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, e.title AS "eventTitle",\n'
    '           COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng, c.address AS address, e.court_id AS "courtId"\n'
    "         FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id\n"
    "         WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz\n"
    "           AND EXISTS (SELECT 1 FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id\n"
    "             WHERE r.event_id = e.id AND r.status = 'confirmed' AND d.id = ANY(COALESCE(r.day_ids, o.day_ids))\n"
    "               AND (r.booked_by_user_id = $3 OR p.user_id = $3 OR p.guardian_user_id = $3))\n"
    "         ORDER BY d.starts_at, d.id"
)

SESSION_ROWS = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.kind,\n'
    "         " + SESSION_PLACE + ' AS title, s.court_id AS "courtId",\n'
    '         sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng",\n'
    '         sc.address AS "scAddress", c.address AS "cAddress"\n'
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id\n"
    "       WHERE (s.id = $1 OR s.offering_id = $2) AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz\n"
    "       ORDER BY s.starts_at, s.id"
)

ENROLLED_SESSIONS = "SELECT DISTINCT b.session_id AS id FROM bookings b WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed'"

EVENT_ROWS = (
    'SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, e.title AS "eventTitle",\n'
    '         COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng, c.address AS address, e.court_id AS "courtId"\n'
    "       FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id\n"
    "       WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz\n"
    "       ORDER BY d.starts_at, d.id"
)

HIDE_DATE = "INSERT INTO chat_thread_removed_dates (conversation_id, user_id, date) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

RESTORE_DATE_ANY = "DELETE FROM chat_thread_removed_dates WHERE conversation_id = ANY($1::text[]) AND user_id = $2 AND date = $3"

HIDE_SESSION = "INSERT INTO chat_thread_removed_sessions (conversation_id, user_id, session_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

RESTORE_SESSION_ANY = "DELETE FROM chat_thread_removed_sessions WHERE conversation_id = ANY($1::text[]) AND user_id = $2 AND session_id = $3"


DIRECT_SESSIONS_SQL = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.kind,\n'
    "           " + SESSION_PLACE + ' AS title, s.court_id AS "courtId",\n'
    '           sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng",\n'
    '           sc.address AS "scAddress", c.address AS "cAddress"\n'
    "         FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "         LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id\n"
    "         WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz\n"
    "           AND EXISTS (SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id\n"
    f"             WHERE b.session_id = s.id AND b.status = 'confirmed' AND {household(3)})\n"
    "         ORDER BY s.starts_at, s.id"
)


def enrolled_days_coach_sql(cover: str) -> str:
    return (
        "SELECT DISTINCT d.id FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_registrations r ON r.event_id = e.id"
        f" JOIN event_options o ON o.id = r.option_id\n         WHERE d.id = ANY($1::text[]) AND r.status = 'confirmed' AND {cover}"
    )


def enrolled_days_sql(cover: str) -> str:
    return (
        "SELECT DISTINCT d.id FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_registrations r ON r.event_id = e.id"
        " JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id\n"
        f"         WHERE d.id = ANY($1::text[]) AND r.status = 'confirmed' AND {cover}"
        " AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"
    )


ENROLLED_SESSIONS_SQL = (
    "SELECT DISTINCT b.session_id AS id FROM bookings b LEFT JOIN players p ON p.id = b.player_id"
    f" WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed' AND {household(2)}"
)


SESSION_PLAYER_COUNTS = (
    "SELECT b.session_id AS id, count(DISTINCT b.player_id)::int AS players FROM bookings b"
    " WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed' GROUP BY b.session_id"
)

DAY_PLAYER_COUNTS = (
    "SELECT d.id AS id, count(DISTINCT r.player_id)::int AS players FROM event_days d"
    " LEFT JOIN event_registrations r ON r.event_id = d.event_id AND r.status = 'confirmed'"
    " LEFT JOIN event_options o ON o.id = r.option_id"
    " WHERE d.id = ANY($1::text[]) AND (r.id IS NULL OR d.id = ANY(COALESCE(r.day_ids, o.day_ids))) GROUP BY d.id"
)

OFFERING_PLAYER_COUNT = (
    "SELECT count(DISTINCT b.player_id)::int AS players FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz"
)

EVENT_PLAYER_COUNT = "SELECT count(DISTINCT r.player_id)::int AS players FROM event_registrations r WHERE r.event_id = $1 AND r.status = 'confirmed'"


DATE_UNREAD_COUNTS = (
    "SELECT m.conversation_id AS id, GREATEST(count(*)::int, CASE WHEN cm.marked_unread THEN 1 ELSE 0 END) AS unread FROM messages m"
    " JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $2"
    " JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id"
    " WHERE m.conversation_id = ANY($1::text[]) AND cm.left_at IS NULL"
    " AND ((m.kind = 'text' AND m.sender_user_id <> $2) OR (m.kind = 'update' AND " + update_visible_sql("m", "$2", "c", "pr") + "))"
    " AND " + arrival_eligible_sql("m", "cm") + " AND m.created_at > COALESCE(cm.last_read_at, 'epoch')"
    " GROUP BY m.conversation_id, cm.marked_unread"
)
