from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.service.move_cards import get_move_cards, post_move_update

if TYPE_CHECKING:
    from app.domains.bookings.types import MoveChangeRow


async def expire_now(db: Db, change_id: str) -> MoveChangeRow:
    async with tx() as t:
        rows = await t.query(repo.LOCK_CHANGE, [change_id])
        assert rows, change_id
        if rows[0]["state"] != "open":
            return rows[0]
        await t.query(repo.END_CHANGE, [change_id, "ended", "expired", None])
        for date in await t.query(repo.DATES_OF, [change_id]):
            if date["state"] == "open":
                await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
        [fresh] = await t.query(repo.GET_CHANGE, [change_id])
        await post_move_update(t, change_id)
        from app.domains.todo.service.move_endings import write_move_ended

        await write_move_ended(t, change_id, "expired", None, get_move_cards)
    return fresh
