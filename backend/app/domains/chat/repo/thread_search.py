from __future__ import annotations

from app.domains.chat.repo.message_details import MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL
from app.domains.chat.repo.visibility import update_visible_sql


def search_sql(has_cursor: bool) -> str:
    window = "AND (m.created_at, m.id) < ($5::timestamptz, $6)" if has_cursor else "AND $5::text IS NULL AND $6::text IS NULL"
    return f"""SELECT {MESSAGE_COLUMNS_SQL}, to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor {MESSAGE_JOINS_SQL}
     WHERE m.conversation_id = $1 AND m.kind = 'text' AND {update_visible_sql("m", "$2", "c", "pr")} AND strpos(lower(m.body), lower($3)) > 0
       {window}
     ORDER BY m.created_at DESC, m.id DESC LIMIT $4"""
