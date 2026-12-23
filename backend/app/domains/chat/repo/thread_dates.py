def household(n: int) -> str:
    return f"(b.booked_by_user_id = ${n} OR p.user_id = ${n} OR p.guardian_user_id = ${n})"


NEXT_SESSION = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1"

NEXT_DAY = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1"

REMOVED_DATES = "SELECT date FROM chat_thread_removed_dates WHERE conversation_id = $1 AND user_id = $2"

OFFERING_DATES = (
    'SELECT (s.starts_at AT TIME ZONE o.timezone)::date::text AS date, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,\n'
    '         s.id AS "sessionId",\n'
    "         (SELECT c2.id FROM conversations c2 WHERE c2.session_id = s.id AND c2.kind = 'offering') AS \"threadId\"\n"
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz\n"
    "       ORDER BY s.starts_at, s.id"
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
    'SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone,\n'
    "           COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng\n"
    "         FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id\n"
    "         WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz\n"
    "           AND EXISTS (SELECT 1 FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id\n"
    "             WHERE r.event_id = e.id AND r.status = 'confirmed' AND d.id = ANY(COALESCE(r.day_ids, o.day_ids))\n"
    "               AND (r.booked_by_user_id = $3 OR p.user_id = $3 OR p.guardian_user_id = $3))\n"
    "         ORDER BY d.starts_at, d.id"
)

SESSION_ROWS = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,\n'
    '         COALESCE(sc.name, c.name, o.location_name) AS title, s.court_id AS "courtId",\n'
    '         sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng"\n'
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id\n"
    "       WHERE (s.id = $1 OR s.offering_id = $2) AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz\n"
    "       ORDER BY s.starts_at, s.id"
)

ENROLLED_SESSIONS = "SELECT DISTINCT b.session_id AS id FROM bookings b WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed'"

EVENT_ROWS = (
    'SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone,\n'
    "         COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng\n"
    "       FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id\n"
    "       WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz\n"
    "       ORDER BY d.starts_at, d.id"
)

HIDE_DATE = "INSERT INTO chat_thread_removed_dates (conversation_id, user_id, date) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"

RESTORE_DATE = "DELETE FROM chat_thread_removed_dates WHERE conversation_id = $1 AND user_id = $2 AND date = $3"


DIRECT_SESSIONS_SQL = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,\n'
    '           COALESCE(sc.name, c.name, o.location_name) AS title, s.court_id AS "courtId",\n'
    '           sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng"\n'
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
