from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.service.blocks import end_everything_between
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.students.repo import blocks as repo
from app.domains.students.service.block_reviews import submit_block_reviews
from app.domains.students.service.blocks import lock_block_pair, remove_pair_follows

if TYPE_CHECKING:
    from app.domains.settlement.types import Effects


async def block(t: Db, provider_id: str, user_id: str) -> Effects:
    coach = (await t.query(repo.COACH_USER, [provider_id]))[0]["userId"]
    await lock_block_pair(t, coach, user_id)
    await t.query(repo.INSERT_PROVIDER_BLOCK, [provider_id, user_id])
    await submit_block_reviews(t, coach, user_id)
    await remove_pair_follows(t, coach, user_id)
    ended = await end_everything_between(t, coach, user_id)
    effects = add_effects(no_effects(), ended["effects"])
    if ended["pages"]:
        effects["checkouts"] = [*(effects.get("checkouts") or []), *ended["pages"]]
    return effects
