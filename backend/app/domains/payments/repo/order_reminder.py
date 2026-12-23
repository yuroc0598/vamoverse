COACH_NAME_SQL = "SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"


def remind_insert_sql(col: str) -> str:
    return f"""INSERT INTO payment_reminders (id, {col}, kind, sent_by_user_id)
     SELECT id, member, 'manual', $3 FROM unnest($1::text[], $2::text[]) AS items(id, member)
     RETURNING sent_at AS "sentAt"
"""


FIRST_EVENT_SQL = 'SELECT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY id LIMIT 1'


ORDER_LOCK_SQL = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY id FOR UPDATE"
