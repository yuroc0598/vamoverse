from __future__ import annotations

from app.domains.chat.repo.visibility import update_visible_sql

THREAD_ROWS = """SELECT c.provider_id AS "providerId", c.kind, pr.timezone, c.direct_user_id AS "directUserId" FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1"""

VIEWER_TIMEZONE = """SELECT timezone FROM users WHERE id = $1"""

PROVIDER_PERSON = """SELECT pr.user_id AS "userId", u.display_name AS coach FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"""

FAMILY_PERSON = """SELECT id AS "userId", display_name AS family FROM users WHERE id = $1"""

BOOKING_SUBJECT = """SELECT o.title AS item, o.kind, s.starts_at AS "startsAt", cu.display_name AS coach, bu.display_name AS family, pr.user_id AS "coachUserId",
          s.id AS "sessionId", b.id AS "bookingId"
         FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
         JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id JOIN users bu ON bu.id = b.booked_by_user_id
         WHERE b.id = (SELECT subject_id FROM messages WHERE id = $1)"""


DAY_ROWS_SQL = f"""SELECT m.id, m.update_kind AS "updateKind", m.title, m.body, m.audience, m.created_at AS "createdAt",
       m.subject_type AS "subjectType", m.subject_id AS "subjectId", e.kind AS "eventKind" FROM messages m
     JOIN conversations c ON c.id = m.conversation_id JOIN providers pr ON pr.id = c.provider_id
     LEFT JOIN event_registrations r ON r.id = m.subject_id AND m.subject_type = 'registration'
     LEFT JOIN events e ON e.id = r.event_id
     WHERE m.conversation_id = $1 AND m.kind = 'update' AND {update_visible_sql("m", "$2", "c", "pr")}
       AND (m.created_at AT TIME ZONE $4)::date = ($3::timestamptz AT TIME ZONE $4)::date
     ORDER BY m.created_at, m.id"""
