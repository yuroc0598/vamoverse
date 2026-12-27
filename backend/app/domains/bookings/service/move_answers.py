from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, tx
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import move_requests as requests_repo
from app.domains.bookings.service.access import require_player_side, with_effects
from app.domains.bookings.service.cancelling import decline_move
from app.domains.bookings.service.move_cards import is_expired
from app.domains.bookings.service.move_decide import answer_change
from app.domains.bookings.service.move_roster import newest_open_for_session
from app.domains.bookings.service.moves import answer_move
from app.domains.bookings.service.records import get_booking, require_booking
from app.shared.wording import MOVE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import (
        Booking,
        ChangeAccepted,
        ChangeDeclined,
        DeclineChangeOutcome,
        MoveAnswered,
        MoveChangeRow,
    )


async def answer_booking_move(db: Db, actor: Actor, booking_id: str, link: str | None) -> MoveAnswered:
    await require_player_side(db, actor, booking_id, link, "answer")
    async with tx() as t:
        await answer_move(t, booking_id)
    return {"message": MOVE_COPY["okDone"]}


async def _open_request(t: Db, booking_id: str) -> tuple[MoveChangeRow | None, Booking]:
    booking = await require_booking(t, booking_id)
    if not booking.get("playerId"):
        return None, booking
    newest = await newest_open_for_session(t, booking.get("sessionId", ""))
    if newest is None or newest["state"] != "open" or is_expired(newest, clock.business_now()):
        return None, booking
    answers = {a["playerId"]: a for a in await t.query(requests_repo.ANSWERS_OF, [newest["id"]])}
    if booking["playerId"] in answers and answers[booking["playerId"]]["answer"] != "pending":
        return None, booking
    return newest, booking


async def accept_lesson_change(db: Db, actor: Actor, booking_id: str, link: str | None) -> ChangeAccepted:
    await require_player_side(db, actor, booking_id, link, "answer")

    async def _accept(t: Db) -> dict[str, Any]:
        newest, booking = await _open_request(t, booking_id)
        if newest is None:
            await answer_move(t, booking_id)
            rows = await t.query(commands_repo.MOVED_REV, [booking_id])
            return {"result": {"bookingId": booking_id, "rev": rows[0]["rev"]}, "effects": {"refunds": [], "charges": []}}
        assert booking["playerId"] is not None
        outcome = await answer_change(t, actor, newest["id"], None, [{"playerId": booking["playerId"], "choice": "yes"}], link)
        outcome["result"] = {"bookingId": booking_id, "rev": clock.business_now()}
        return outcome

    return await with_effects(db, _accept)


async def decline_lesson_change(db: Db, actor: Actor, booking_id: str, link: str | None) -> ChangeDeclined:
    await require_player_side(db, actor, booking_id, link, "answer")
    return await with_effects(db, lambda t: _decline_change_result(t, actor, booking_id, link))


async def _decline_change_result(t: Db, actor: Actor, booking_id: str, link: str | None) -> DeclineChangeOutcome:
    newest, booking = await _open_request(t, booking_id)
    if newest is None:
        outcome = await decline_move(t, booking_id)
        terms = outcome["terms"]
        return {
            "result": {"bookingId": booking["id"], "status": booking["status"], "message": terms["summary"]},
            "effects": outcome["effects"],
        }
    assert booking["playerId"] is not None
    outcome = await answer_change(t, actor, newest["id"], None, [{"playerId": booking["playerId"], "choice": "no"}], link)
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return {"result": {"bookingId": booking_id, "status": updated["status"], "message": "Declined."}, "effects": outcome["effects"]}
