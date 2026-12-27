from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.repo import blocks as repo
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.records import lock_session, no_effects
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.events.repo import events as events_repo
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.payments.service.core import cancel_open_checkouts

if TYPE_CHECKING:
    from app.domains.bookings.types import ChildRequestsClosed, ChildRequestsClosedCounts, PairClosed, PairClosedCounts

PAIR_BOOKING_STATUSES = ["held", "invited", "requested", "waitlisted", "offered"]

PAIR_REG_STATUSES = ["held", "invited", "waitlisted", "offered"]

PAIR_LESSON_STATUSES = ["requested", "waitlisted", "invited"]

SEAT_HOLDING_STATUSES = ("held", "invited", "offered")


async def close_invite_request(t: Db, booking_id: str, terminal: str) -> None:
    await t.query(repo.END_INVITE_REQUEST, [booking_id, terminal])


async def end_everything_between(t: Db, user_a_id: str, user_b_id: str) -> PairClosed:
    closed: PairClosedCounts = {"bookings": 0, "registrations": 0, "lessonRequests": 0}
    pages: list[str] = []
    if not user_a_id or not user_b_id or user_a_id == user_b_id:
        return {"effects": no_effects(), "pages": pages, "closed": closed}
    bookings = await t.query(repo.PAIR_OPEN_BOOKINGS, [user_a_id, user_b_id, PAIR_BOOKING_STATUSES])
    sessions: list[str] = []
    from app.domains.todo.service.invite_endings import write_invite_ended
    from app.domains.todo.service.offer_endings import write_offer_ended

    for b in bookings:
        pages.extend(await cancel_pending_checkouts(t, b["id"]))
        if b["status"] == "invited":
            await t.query(repo.END_BOOKING_BLOCKED, [b["id"], "expired"])
            await write_invite_ended(t, "block", booking_id=b["id"])
        else:
            await t.query(repo.END_BOOKING, [b["id"], "declined" if b["status"] == "requested" else "expired"])
            if b["status"] == "offered":
                await write_offer_ended(t, "unavailable", booking_id=b["id"])
        closed["bookings"] += 1
        if b["status"] in SEAT_HOLDING_STATUSES and b["sessionId"] not in sessions:
            sessions.append(b["sessionId"])
    for session_id in sessions:
        await promote_waitlist(t, await lock_session(t, session_id))
    regs = await t.query(repo.PAIR_OPEN_REGS, [user_a_id, user_b_id, PAIR_REG_STATUSES])
    event_ids: list[str] = []
    for r in regs:
        pages.extend(await cancel_open_checkouts(t, {"registrationId": r["id"]}))
        if r.get("status") == "invited":
            await t.query(repo.END_REG_BLOCKED, [r["id"], "expired"])
            await write_invite_ended(t, "block", registration_id=r["id"])
        else:
            await t.query(repo.END_REG, [r["id"], "expired"])
            if r.get("status") == "offered":
                await write_offer_ended(t, "unavailable", registration_id=r["id"])
        closed["registrations"] += 1
        if r["eventId"] not in event_ids:
            event_ids.append(r["eventId"])
    if event_ids:
        for event in await t.query(events_repo.EVENTS_BY_IDS, [event_ids]):
            await promote_event_waitlist(t, event)
    for row in await t.query(repo.PAIR_OPEN_LESSON_REQUESTS, [user_a_id, user_b_id, PAIR_LESSON_STATUSES]):
        await t.query(repo.END_LESSON_REQUEST, [row["id"], "expired"])
        closed["lessonRequests"] += 1
    return {"effects": no_effects(), "pages": pages, "closed": closed}


async def end_child_requests(t: Db, player_id: str) -> ChildRequestsClosed:
    closed: ChildRequestsClosedCounts = {"bookings": 0, "lessonRequests": 0}
    pages: list[str] = []
    booking_ids: list[str] = []
    lesson_request_ids: list[str] = []
    for b in await t.query(repo.CHILD_OPEN_BOOKINGS, [player_id, ["requested"]]):
        pages.extend(await cancel_pending_checkouts(t, b["id"]))
        await t.query(repo.END_BOOKING, [b["id"], "declined"])
        closed["bookings"] += 1
        booking_ids.append(b["id"])
    for row in await t.query(repo.CHILD_OPEN_LESSON_REQUESTS, [player_id, PAIR_LESSON_STATUSES]):
        await t.query(repo.END_LESSON_REQUEST, [row["id"], "expired"])
        closed["lessonRequests"] += 1
        lesson_request_ids.append(row["id"])
    return {"pages": pages, "closed": closed, "bookingIds": booking_ids, "lessonRequestIds": lesson_request_ids}
