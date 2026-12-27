from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.move_preview import StoreOptions, _place, open_token, preview_coach_move
from app.domains.bookings.service.move_requests import _refuse, _store_request
from app.domains.bookings.service.move_time import ask_deadline
from app.domains.bookings.service.queries import booking_access
from app.domains.bookings.service.records import get_booking
from app.domains.schedule.schemas import CoachMovePlace, CoachMoveWish
from app.domains.schedule.service.sessions import require_session
from app.shared import time as ttime

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.schemas import FamilyMoveAsk
    from app.domains.bookings.types import Booking, MoveRequestOutcome
    from app.domains.schedule.types import SessionView


async def _check_pin(booking: Booking, session: SessionView, version: str) -> None:
    seen = open_token(version)
    if seen is None:
        raise fail.conflict("The booking changed. Check it again.", {"reason": "version_changed"})
    if seen.get("b") != booking.get("id") or seen.get("s") != session.get("id"):
        raise fail.conflict("The booking changed. Check it again.", {"reason": "version_changed"})
    if seen.get("t") != clock.ms(session["startsAt"]):
        raise fail.conflict("The time changed in the meantime. Nothing was sent.", {"reason": "time_changed"})
    if seen.get("p") != booking.get("priceCents") or seen.get("ps") != booking.get("paymentStatus"):
        raise fail.conflict("The price changed in the meantime. Nothing was sent.", {"reason": "price_changed"})


def _free_time(ref: str) -> tuple[datetime, datetime] | None:
    seen = open_token(ref)
    if seen is None or seen.get("s") is not None or not seen.get("t") or not seen.get("e"):
        return None
    return clock.from_ms(seen["t"]), clock.from_ms(seen["e"])


async def _target_session(db: Db, session: SessionView, ref: str) -> SessionView:
    seen = open_token(ref)
    if seen is None or not seen.get("s"):
        raise fail.bad_request("Pick a time from the list.", {"reason": "time_invalid"})
    target = await require_session(db, seen["s"])
    if target["providerId"] != session["providerId"] or target["status"] != "scheduled":
        raise fail.conflict("That time is gone. Pick another.", {"reason": "time_unavailable"})
    if clock.ms(target["startsAt"]) != seen.get("t"):
        raise fail.conflict("That time is gone. Pick another.", {"reason": "time_unavailable"})
    if clock.ms(target["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("That time is gone. Pick another.", {"reason": "time_unavailable"})
    if await db.query(repo.SESSION_ROSTER_OPEN, [target["id"], list(OPEN_STATUSES)]):
        raise fail.conflict("That time is gone. Pick another.", {"reason": "time_unavailable"})
    return target


def _wish_for(session: SessionView, target: SessionView | None, place: Any, free: tuple[datetime, datetime] | None = None) -> CoachMoveWish:
    court = CoachMovePlace(court_id=place.court_id, text=place.text) if place is not None else None
    if free is not None:
        length = (clock.ms(session["endsAt"]) - clock.ms(session["startsAt"])) // 60_000
        if (clock.ms(free[1]) - clock.ms(free[0])) // 60_000 < length:
            raise fail.conflict("That time is gone. Pick another.", {"reason": "time_unavailable"})
        parts = ttime.zoned_parts(free[0], session["timezone"])
        return CoachMoveWish(session_id=session["id"], date=str(parts["date"]), start_time=str(parts["time"]), duration_minutes=length, place=court)
    if target is None:
        return CoachMoveWish(session_id=session["id"], place=court)
    parts = ttime.zoned_parts(target["startsAt"], session["timezone"])
    minutes = (clock.ms(session["endsAt"]) - clock.ms(session["startsAt"])) // 60_000
    return CoachMoveWish(session_id=session["id"], date=str(parts["date"]), start_time=str(parts["time"]), duration_minutes=minutes, place=court)


async def create_family_request(db: Db, actor: Actor, booking_id: str, body: FamilyMoveAsk) -> MoveRequestOutcome:
    booking = await get_booking(db, booking_id)
    if booking is None:
        raise fail.not_found("Booking")
    access = await booking_access(db, actor, booking, None)
    if access == "provider":
        raise fail.forbidden("Coaches ask from the session page.", {"reason": "coach_route"})
    session = await require_session(db, booking["sessionId"])
    if session["capacity"] != 1:
        raise fail.forbidden("Only a one-on-one lesson can be asked to move.", {"reason": "not_one_on_one"})
    if clock.past_cutoff(clock.ms(clock.business_now()), ask_deadline(booking, session)):
        raise fail.conflict("It’s too late to ask for a new time. Message the coach instead.", {"reason": "too_late"})
    await _check_pin(booking, session, body.version)
    if body.time is None and body.place is None:
        raise fail.bad_request("Pick a new time or place.", {"reason": "no_change"})
    free = _free_time(body.time) if body.time else None
    target = None if free is not None else (await _target_session(db, session, body.time) if body.time else None)
    wish = _wish_for(session, target, body.place, free)
    preview = await preview_coach_move(db, session["providerId"], wish, [target["id"]] if target else None)
    if preview["refusal"]:
        _refuse(preview["refusal"]["reason"], "This can’t move there. Pick another day or time.", preview)
    roster = await db.query(repo.SESSION_ROSTER_OPEN, [session["id"], list(OPEN_STATUSES)])
    old_court, new_court, _, _ = await _place(db, session["providerId"], session, wish)
    opts = StoreOptions(body=body, courts={session["id"]: (old_court, new_court)}, wish=wish, asked_by="player", ignore=[target["id"]] if target else None)
    return await _store_request(db, session["providerId"], actor.get("userId", ""), preview, roster, opts)
