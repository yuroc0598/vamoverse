from __future__ import annotations

import asyncio

from app.core import clock
from app.core.db import Db
from app.core.log import logger
from app.domains.bookings.repo import sweep as repo
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.events.service.waitlist import expire_registration_holds


async def release_expired_holds(db: Db) -> None:
    try:
        bookings, signups = await asyncio.gather(
            db.query(repo.HELD_EXISTS),
            db.query(repo.SIGNUP_EXISTS, [clock.business_now()]),
        )
        if bookings:
            await expire_holds(db)
        if signups:
            await expire_registration_holds(db)
    except Exception as error:
        logger.error("holds.release_on_read_failed", {"error": error})
