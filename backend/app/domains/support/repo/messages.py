from datetime import datetime

from app.core.db import Db


async def insert(db: Db, message_id: str, user_id: str, body: str) -> datetime:
    rows = await db.query(
        'INSERT INTO support_messages (id, user_id, body) VALUES ($1, $2, $3) RETURNING created_at AS "createdAt"',
        [message_id, user_id, body],
    )
    return rows[0]["createdAt"]
