from datetime import timedelta
from typing import TypedDict

from app.core import clock, text
from app.core.clock import Instant
from app.core.db import Db
from app.core.errors import fail
from app.core.ids import new_id
from app.core.log import logger
from app.core.ratelimit import bump
from app.domains.support.repo import messages as repo

HOUR = 3600
PER_HOUR = 5


class SupportMessage(TypedDict):
    id: str
    createdAt: Instant


async def send_support_message(db: Db, user_id: str, message: str) -> SupportMessage:
    if await bump(db, f"support-message:{user_id}", HOUR) > PER_HOUR:
        raise fail.rate_limited(
            {"reason": "rate_limited", "retryAt": clock.now() + timedelta(seconds=HOUR)},
            "You have sent a few messages already. Please try again in a little while.",
        )
    message_id = new_id("spm")
    created_at = await repo.insert(db, message_id, user_id, message)
    logger.info("support.message_received", {"id": message_id, "userId": user_id, "length": text.length(message)})
    return {"id": message_id, "createdAt": created_at}
