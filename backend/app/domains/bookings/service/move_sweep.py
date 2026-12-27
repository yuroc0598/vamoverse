from app.core import clock
from app.core.db import Db
from app.core.isolate import for_each_isolated
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.service.move_expire import expire_now


async def expire_open_moves(db: Db) -> int:
    due = await db.query(repo.EXPIRED_OPEN, [clock.business_now()])
    await for_each_isolated(due, "moves.sweep_failed", lambda row: row["id"], lambda row: expire_now(db, row["id"]))
    return len(due)
