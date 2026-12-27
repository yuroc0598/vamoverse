from contextlib import suppress

from app.core.db import db
from app.core.log import logger
from app.domains.calendar_sync.repo import connections as repo
from app.domains.calendar_sync.service import oauth


async def forget(user_id: str) -> None:
    try:
        rows = await db.query(repo.SELECT_ALL_TOKENS, [user_id])
    except Exception as error:
        logger.error("calendar_sync.forget failed", {"error": error})
        return
    try:
        await db.query(repo.DELETE_USER_STATES, [user_id])
        await db.query(repo.DELETE_USER_GRANTS, [user_id])
        await db.query(repo.DELETE_USER_CONNECTIONS, [user_id])
    except Exception as error:
        logger.error("calendar_sync.forget failed", {"error": error})
    for row in rows:
        with suppress(Exception):
            await oauth.revoke_saved(row["provider"], row["accessToken"], row["refreshToken"])
