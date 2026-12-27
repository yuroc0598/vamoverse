from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core.db import Db, tx
from app.core.errors import pg_code
from app.core.log import logger
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.service.move_cards import get_move_cards, post_move_update
from app.domains.bookings.service.move_decide import decide_open_dates
from app.domains.bookings.service.records import add_effects, no_effects

if TYPE_CHECKING:
    from app.domains.bookings.types import MoveChangeRow
    from app.domains.settlement.types import Effects, UndecidedMove


async def _try_lock(t: Db, change_id: str) -> MoveChangeRow | None:
    await t.query(repo.TRY_LOCK_SAVEPOINT)
    try:
        [change] = await t.query(repo.LOCK_CHANGE_NOWAIT, [change_id])
    except BaseException as locked:
        if pg_code(locked) == "55P03":
            await t.query(repo.TRY_LOCK_ROLLBACK)
            await t.query(repo.TRY_LOCK_RELEASE)
            return None
        raise
    await t.query(repo.TRY_LOCK_RELEASE)
    return change


async def end_open_requests(t: Db, *, booking: Mapping[str, Any] | None = None, session_id: str | None = None, ended_by_user_id: str | None = None) -> Effects:
    sid = session_id or (booking.get("sessionId") or booking.get("session_id") if booking is not None else None)
    assert sid is not None
    effects = no_effects()
    for found in await t.query(repo.OPEN_CHANGES_FOR_SESSION, [sid]):
        move: UndecidedMove = {"changeId": found["id"], "sessionId": sid, "dayId": None, "wholeDate": booking is None, "endedByUserId": ended_by_user_id}
        change = await _try_lock(t, found["id"])
        if change is None:
            effects["undecidedMoves"] = [*(effects.get("undecidedMoves") or []), move]
        elif change["state"] == "open":
            add_effects(effects, await settle_change(t, change, move))
    return effects


async def settle_change(t: Db, change: MoveChangeRow, move: UndecidedMove) -> Effects:
    if change["kind"] == "class" and not move["wholeDate"]:
        _, effects = await decide_open_dates(t, change)
        return effects
    open_dates = [d for d in await t.query(repo.DATES_OF, [change["id"]]) if d["state"] == "open"]
    mine = [d for d in open_dates if (d["sessionId"], d["dayId"]) == (move["sessionId"], move["dayId"])]
    for date in mine:
        await t.query(repo.SET_DATE_STATE, [date["id"], "cancelled" if move["wholeDate"] else "stayed"])
    if len(mine) == len(open_dates):
        from app.domains.todo.service.move_endings import write_move_ended

        await t.query(repo.END_CHANGE, [change["id"], "ended", "cancelled", move["endedByUserId"]])
        await write_move_ended(t, change["id"], "cancelled", move["endedByUserId"], get_move_cards)
        await post_move_update(t, change["id"])
    elif mine:
        await t.query(repo.TOUCH_CHANGE, [change["id"]])
        await post_move_update(t, change["id"])
    return no_effects()


async def decide_undecided(moves: list[UndecidedMove]) -> Effects:
    effects = no_effects()
    for move in moves:
        try:
            async with tx() as t:
                [change] = await t.query(repo.LOCK_CHANGE, [move["changeId"]])
                found = await settle_change(t, change, move) if change["state"] == "open" else no_effects()
            add_effects(effects, found)
        except Exception as error:
            logger.error("moves.undecided_failed", {"error": error, "changeId": move["changeId"]})
    return effects
