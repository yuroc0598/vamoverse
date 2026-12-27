from __future__ import annotations

from app.domains.chat.repo.message_details import MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL
from app.domains.chat.repo.visibility import update_visible_sql

ANCHOR_OF_SQL = f"""SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
   WHERE m.id = $1 AND m.conversation_id = $2 AND m.kind IN ('text', 'update', 'location', 'contact') AND {update_visible_sql("m", "$3", "c", "pr")}"""


def side_sql(direction: str) -> str:
    cmp = "<" if direction == "older" else ">"
    order = "DESC" if direction == "older" else "ASC"
    return f"""SELECT {MESSAGE_COLUMNS_SQL} {MESSAGE_JOINS_SQL}
     WHERE m.conversation_id = $1 AND {update_visible_sql("m", "$2", "c", "pr")}
       AND (m.created_at, m.id) {cmp} (SELECT a.created_at, a.id FROM messages a WHERE a.id = $3)
     ORDER BY m.created_at {order}, m.id {order} LIMIT $4"""


OWN_ROW = f"""SELECT {MESSAGE_COLUMNS_SQL} {MESSAGE_JOINS_SQL} WHERE m.id = $3 AND m.conversation_id = $1 AND $2::text IS NOT NULL"""
