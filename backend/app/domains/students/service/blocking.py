from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.bookings.service.cancelling import cancel_booking
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.events.service.withdrawals import remove_registration
from app.domains.students.repo import blocks as repo
from app.domains.students.service.block_reviews import submit_block_reviews
from app.domains.students.service.blocks import lock_block_pair

if TYPE_CHECKING:
    from app.domains.settlement.types import Effects


async def block(t: Db, provider_id: str, user_id: str) -> Effects:
    coach = (await t.query(repo.COACH_USER, [provider_id]))[0]["userId"]
    await lock_block_pair(t, coach, user_id)
    await t.query(repo.INSERT_PROVIDER_BLOCK, [provider_id, user_id])
    await submit_block_reviews(t, coach, user_id)
    effects = no_effects()
    bookings = await t.query(repo.BLOCK_BOOKINGS_SQL, [provider_id, user_id, clock.business_now()])
    for b in bookings:
        add_effects(effects, (await cancel_booking(t, b["id"], by_provider=True))["effects"])
    regs = await t.query(repo.BLOCK_REGS_SQL, [provider_id, user_id])
    for r in regs:
        add_effects(effects, (await remove_registration(t, r["id"], "full", coach))["effects"])
    return effects
