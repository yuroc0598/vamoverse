OFFERING_CHAT = 'SELECT id, provider_id AS "providerId", kind, title, audience, timezone, chat_mode AS "chatMode", archive_after_weeks AS "archiveWeeks" FROM offerings WHERE id = $1'

OFFERING_CHAT_ANY = 'SELECT id, provider_id AS "providerId", kind, title, audience, timezone, chat_mode AS "chatMode", archive_after_weeks AS "archiveWeeks" FROM offerings WHERE id = ANY($1::text[])'

OFFERING_CHAT_SET = "UPDATE offerings SET chat_mode = $2, archive_after_weeks = $3 WHERE id = $1"

PROVIDER_USER = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

SERIES_FIND = "SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL"

SERIES_FIND_ANY = "SELECT offering_id, id FROM conversations WHERE kind = 'offering' AND offering_id = ANY($1::text[]) AND session_id IS NULL"

DATE_THREADS_ANY = "SELECT offering_id, id FROM conversations WHERE kind = 'offering' AND offering_id = ANY($1::text[]) AND session_id IS NOT NULL"

OFFERINGS_WITHOUT_SERIES = (
    'SELECT o.id, o.provider_id AS "providerId", o.title, o.audience FROM offerings o\n'
    "       WHERE o.kind IN ('group', 'semi_private') AND o.status = 'active'\n"
    "       AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.kind = 'offering' AND c.offering_id = o.id AND c.session_id IS NULL)"
)

COMING_SESSIONS = (
    'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status, o.timezone, o.title, o.audience, o.provider_id AS "providerId"\n'
    "       FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    "       WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz\n"
    "       ORDER BY s.starts_at, s.id"
)

SESSION_CHAT_FIND = "SELECT id FROM conversations WHERE kind = 'offering' AND session_id = $1"

CHAT_MESSAGE_COUNTS = "SELECT conversation_id AS id, count(*)::int AS messages FROM messages WHERE conversation_id = ANY($1::text[]) GROUP BY 1"

CLASS_MODE_LINE = "INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, system_kind) VALUES ($1, $2, $3, $4, 'system', 'chat_mode')"

DATE_CHAT_ROW = (
    'SELECT c.session_id AS "sessionId", o.chat_mode AS "chatMode", o.archive_after_weeks AS "archiveWeeks", o.timezone, s.starts_at AS "startsAt"\n'
    "       FROM conversations c JOIN offerings o ON o.id = c.offering_id JOIN sessions s ON s.id = c.session_id\n"
    "       WHERE c.id = $1 AND c.kind = 'offering' AND c.session_id IS NOT NULL"
)


def date_chat_archived_sql(session_table: str, offering_table: str, now: str) -> str:
    return (
        f"({offering_table}.chat_mode = 'one' OR ({offering_table}.archive_after_weeks IS NOT NULL"
        f" AND (({session_table}.starts_at AT TIME ZONE {offering_table}.timezone)::date + ({offering_table}.archive_after_weeks * 7)"
        f" < ({now} AT TIME ZONE {offering_table}.timezone)::date)))"
    )
