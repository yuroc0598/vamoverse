from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.service.access import require_player_side, with_effects
from app.domains.bookings.service.cancelling import decline_move
from app.domains.bookings.service.moves import answer_move
from app.shared.wording import MOVE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import ChangeAccepted, ChangeDeclined, DeclineChangeOutcome, MoveAnswered


async def answer_booking_move(db: Db, actor: Actor, booking_id: str, link: str | None) -> MoveAnswered:
    await require_player_side(db, actor, booking_id, link, "answer")
    async with tx() as t:
        await answer_move(t, booking_id)
    return {"message": MOVE_COPY["okDone"]}


async def accept_lesson_change(db: Db, actor: Actor, booking_id: str, link: str | None) -> ChangeAccepted:
    await require_player_side(db, actor, booking_id, link, "answer")
    async with tx() as t:
        await answer_move(t, booking_id)
        rows = await t.query(commands_repo.MOVED_REV, [booking_id])
        rev = rows[0]["rev"]
    return {"bookingId": booking_id, "rev": rev}


async def decline_lesson_change(db: Db, actor: Actor, booking_id: str, link: str | None) -> ChangeDeclined:
    await require_player_side(db, actor, booking_id, link, "answer")
    return await with_effects(db, lambda t: _decline_change_result(t, booking_id))


async def _decline_change_result(t: Db, booking_id: str) -> DeclineChangeOutcome:
    outcome = await decline_move(t, booking_id)
    booking = outcome["booking"]
    terms = outcome["terms"]
    return {
        "result": {"bookingId": booking["id"], "status": booking["status"], "message": terms["summary"]},
        "effects": outcome["effects"],
    }
