from app.core import clock
from app.core.db import Db
from app.domains.students.repo import block_reviews as repo


async def submit_block_reviews(t: Db, a_user_id: str, b_user_id: str) -> int:
    rows = await t.query(repo.SUBMIT_REVIEWS, [a_user_id, b_user_id, clock.business_now()])
    return len(rows)


async def booking_settlement_held(t: Db, booking_id: str) -> bool:
    rows = await t.query(repo.SETTLEMENT_HELD, [booking_id])
    return bool(rows)
