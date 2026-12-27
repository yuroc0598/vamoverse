from __future__ import annotations

from app.domains.chat.repo.threads import host_sql, past_part_sql
from app.domains.chat.repo.visibility import update_visible_sql


def reader_sql(conversation: str, viewer: str) -> str:
    return f"""(EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = {conversation} AND cm.user_id = {viewer} AND cm.left_at IS NULL)
  AND ({viewer} = (SELECT rp.user_id FROM conversations rc JOIN providers rp ON rp.id = rc.provider_id WHERE rc.id = {conversation})
    OR NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN conversations rc ON rc.provider_id = vb.provider_id WHERE rc.id = {conversation} AND vb.user_id = {viewer})))"""


def own_details_sql(lock: bool) -> str:
    tail = " FOR UPDATE" if lock else ""
    return f"""SELECT plan, description, time_text AS "timeText", place_name AS "placeName", place_note AS "placeNote" FROM chat_group_details WHERE conversation_id = $1{tail}"""


def offering_facts_sql(has_at: bool) -> str:
    first_at = "now()" if not has_at else "COALESCE($2::timestamptz, now())"
    return f"""SELECT o.repeat_weekdays AS weekdays, o.repeat_every_weeks AS every, to_char(o.start_time, 'HH24:MI') AS "startTime", o.timezone,
         (SELECT min(s.starts_at) FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > {first_at}) AS "firstAt",
         COALESCE(ct.name, o.location_name) AS "placeName", o.location_note AS "placeNote", o.description, o.audience
       FROM conversations c JOIN offerings o ON o.id = c.offering_id LEFT JOIN courts ct ON ct.id = o.court_id WHERE c.id = $1"""


EVENT_FACTS = """SELECT (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startDate",
         (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "endDate",
         COALESCE(ct.name, e.location_name) AS "placeName", e.location_note AS "placeNote", e.description, e.audience
       FROM conversations c JOIN events e ON e.id = c.event_id LEFT JOIN courts ct ON ct.id = e.court_id WHERE c.id = $1"""


FAMILIES_OFFERING = """SELECT COUNT(DISTINCT COALESCE(p.guardian_user_id, b.booked_by_user_id)) AS n
       FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
       WHERE s.offering_id = (SELECT offering_id FROM conversations WHERE id = $1) AND b.status = 'confirmed'"""


FAMILIES_EVENT = """SELECT COUNT(DISTINCT COALESCE(p.guardian_user_id, r.booked_by_user_id)) AS n
       FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
       WHERE r.event_id = (SELECT event_id FROM conversations WHERE id = $1) AND r.status = 'confirmed'"""


def stamp(column: str) -> str:
    return f"""to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')"""


def pins_sql(has_cursor: bool) -> str:
    window = "AND (p.pinned_at, p.id) < ($3::timestamptz, $4)" if has_cursor else "AND $3::text IS NULL AND $4::text IS NULL"
    return f"""SELECT p.id, p.kind, p.body, p.origin_at AS "sentAt", p.author_user_id AS "authorId", {stamp("p.pinned_at")} AS cursor,
       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
        WHERE m.id = COALESCE(p.message_id, (SELECT a.message_id FROM chat_group_announcements a WHERE a.id = p.announcement_id)) AND m.conversation_id = p.conversation_id AND m.kind = 'text'
          AND {update_visible_sql("m", "$5::text", "c", "pr")}) AS "jumpId"
     FROM chat_group_pins p
     WHERE p.conversation_id = $1 AND {reader_sql("p.conversation_id", "$5::text")} {window}
     ORDER BY p.pinned_at DESC, p.id DESC LIMIT $2"""


def announcements_sql(has_cursor: bool) -> str:
    window = "AND (a.created_at, a.id) < ($3::timestamptz, $4)" if has_cursor else "AND $3::text IS NULL AND $4::text IS NULL"
    return f"""SELECT a.id, a.body, a.created_at AS "sentAt", a.author_user_id AS "authorId", {stamp("a.created_at")} AS cursor,
       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
        WHERE m.id = a.message_id AND m.conversation_id = a.conversation_id AND m.kind = 'text' AND {update_visible_sql("m", "$5::text", "c", "pr")}) AS "jumpId",
       EXISTS (SELECT 1 FROM chat_group_pins p WHERE p.announcement_id = a.id) AS pinned
     FROM chat_group_announcements a
     WHERE a.conversation_id = $1 AND {reader_sql("a.conversation_id", "$5::text")} {window}
     ORDER BY a.created_at DESC, a.id DESC LIMIT $2"""


STILL_READER_SQL = f"""SELECT {reader_sql("$1::text", "$2::text")} AS ok"""


AUTHORS_SQL = f"""SELECT u.id AS "userId", u.display_name AS name, u.avatar_url AS "photoUrl", COALESCE({host_sql("u.id")}, false) AS host,
       sm.show_name AS "showName", sm.alias, (sm.left_at IS NULL AND sm.user_id IS NOT NULL) AS active, (u.deleted_at IS NOT NULL) AS deleted
     FROM users u JOIN conversations c ON c.id = $1 LEFT JOIN providers pr ON pr.id = c.provider_id
       LEFT JOIN conversation_members sm ON sm.conversation_id = c.id AND sm.user_id = u.id
     WHERE u.id = ANY($2::text[])"""


def past_sql(at_sql: str) -> str:
    return f"SELECT {past_part_sql(at_sql)} AS past FROM conversations c WHERE c.id = $1"


ROSTER_SQL = f"""SELECT u.id AS "userId", u.display_name AS name, {host_sql("u.id")} AS host, m.show_name AS "showName", m.alias, u.avatar_url AS "photoUrl"
     FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL ORDER BY {host_sql("u.id")} DESC, m.joined_at, u.id LIMIT $2"""


TOTALS_SQL = f"""SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT {host_sql("m.user_id")})::int AS others
     FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL"""
