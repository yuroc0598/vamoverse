from __future__ import annotations

from app.domains.chat.repo.threads import past_part_sql

OWNER_OF_SQL = f"""SELECT c.kind, pr.user_id AS "providerUserId", {past_part_sql()} AS ended,
       (EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL)
        OR (c.kind = 'event' AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $2 AND h.status = 'accepted'))) AS participant
     FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1"""


UPSERT_DETAILS = """INSERT INTO chat_group_details (conversation_id, time_text, place_name, place_note, description, plan, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (conversation_id) DO UPDATE SET time_text = EXCLUDED.time_text, place_name = EXCLUDED.place_name, place_note = EXCLUDED.place_note,
         description = EXCLUDED.description, plan = EXCLUDED.plan, updated_at = now()"""
