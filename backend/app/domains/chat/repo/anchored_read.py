from app.domains.chat.repo.message_details import MESSAGE_COLUMNS_SQL, MESSAGE_JOINS_SQL
from app.domains.chat.repo.visibility import update_visible_sql

ANCHOR_SQL = (
    "SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    f"     WHERE m.id = $1 AND m.conversation_id = $2 AND m.kind = 'text' AND {update_visible_sql('m', '$3', 'c', 'pr')}"
)


OWN_SQL = "SELECT " + MESSAGE_COLUMNS_SQL + " " + MESSAGE_JOINS_SQL + " WHERE m.id = $3 AND m.conversation_id = $1 AND $2::text IS NOT NULL"


def side_sql(op: str, order: str) -> str:
    return (
        "SELECT " + MESSAGE_COLUMNS_SQL + " " + MESSAGE_JOINS_SQL + "\n"
        f"     WHERE m.conversation_id = $1 AND {update_visible_sql('m', '$2', 'c', 'pr')}\n"
        f"       AND (m.created_at, m.id) {op} (SELECT a.created_at, a.id FROM messages a WHERE a.id = $3)\n"
        f"     ORDER BY m.created_at {order}, m.id {order} LIMIT $4"
    )
