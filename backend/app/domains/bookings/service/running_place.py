from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db
from app.domains.bookings.repo import placing as placing_repo
from app.domains.bookings.repo import records as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.records import as_dt, one_on_one_clash

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking
    from app.domains.schedule.types import SessionView


def place_runs(booking: Booking) -> bool:
    if booking["status"] not in ("held", "offered", "invited"):
        return False
    until = booking["holdExpiresAt"] if booking["status"] == "held" else booking["offerExpiresAt"]
    return until is None or clock.ms(as_dt(until)) > clock.ms(clock.business_now())


async def room_beside(t: Db, session: SessionView, bookings: list[Booking], *, running: bool) -> bool:
    [row] = await t.query(repo.SEATS_TAKEN_BESIDE, [session["id"], clock.business_now(), [b["id"] for b in bookings], running])
    return row["n"] + len(bookings) <= session["capacity"]


async def ended_places_fit(t: Db, session: SessionView, ended: list[Booking], paid_together: list[str]) -> bool:
    if session["status"] != "scheduled" or clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        return False
    if not await room_beside(t, session, ended, running=False):
        return False
    if await t.query(placing_repo.OTHER_OPEN, [session["id"], [b["playerId"] for b in ended], paid_together, list(OPEN_STATUSES)]):
        return False
    return not await one_on_one_clash(t, session)


async def place_kept(t: Db, session: SessionView, booking: Booking) -> bool:
    if place_runs(booking):
        return await room_beside(t, session, [booking], running=True)
    return booking["status"] == "held" and await ended_places_fit(t, session, [booking], [booking["id"]])


async def paid_together_fit(t: Db, session: SessionView, bookings: list[Booking]) -> bool:
    ended = [b for b in bookings if not place_runs(b)]
    if not ended:
        return await room_beside(t, session, bookings, running=True)
    if any(b["status"] in ("offered", "invited") for b in ended):
        return False
    return await ended_places_fit(t, session, ended, [b["id"] for b in bookings])


async def let_in(t: Db, session: SessionView, booking: Booking) -> Literal["venmo", "zelle", "cash"] | None:
    above_the_limit = not await room_beside(t, session, [booking], running=False)
    way = None if booking["payMethod"] == "card" else booking["payMethod"]
    await t.query(repo.LET_IN_UPDATE, [booking["id"], way, clock.business_now() if above_the_limit else None])
    return way
