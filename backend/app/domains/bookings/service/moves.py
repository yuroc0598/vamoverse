from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from app.core import clock, text
from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.bookings.repo import moves as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.records import as_dt, notify_booker, short_time, whose_booking
from app.shared.names import first_name
from app.shared.time import format_date_time, zoned_parts
from app.shared.wording import MOVE_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import SessionView


async def mark_moved_by_coach(t: Db, session_ids: list[str]) -> None:
    if session_ids:
        await t.query(repo.MARK_MOVED, [session_ids, list(OPEN_STATUSES)])


async def answer_move(t: Db, booking_id: str) -> None:
    rows = await t.query(repo.ANSWER_MOVE, [booking_id, list(OPEN_STATUSES)])
    if not rows:
        raise fail.conflict(MOVE_COPY["nothingToAnswer"], {"reason": "nothing_to_answer"})


async def remind_moved(db: Db) -> int:
    due = await db.query(repo.REMIND_DUE, [list(OPEN_STATUSES), clock.business_now()])
    for b in due:
        async with tx() as t:
            claimed = await t.query(repo.REMIND_CLAIM, [b["id"]])
            if not claimed:
                continue
            await notify_booker(
                t,
                b,
                "session.move_reminder",
                text.fill(MOVE_COPY["reminderTitle"], title=b["title"], when=format_date_time(b["startsAt"], b["timezone"])),
                MOVE_COPY["reminderBody"],
                f"move_reminder:{b['id']}",
            )
    return len(due)


def _weekday_short(at: datetime, tz: str) -> str:
    return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][at.astimezone(ZoneInfo(tz)).weekday()]


def move_ask_text(coach: str, whose: str, title: str, from_: datetime | None, to: datetime, tz: str, court: str | None = None) -> str:
    if from_ is None:
        base = text.fill(MOVE_COPY["ask"], coach=first_name(coach), when=format_date_time(to, tz))
    else:
        same_day = zoned_parts(as_dt(from_), tz)["date"] == zoned_parts(as_dt(to), tz)["date"]
        day = _weekday_short(as_dt(from_), tz)
        a = short_time(as_dt(from_), tz)
        b = short_time(as_dt(to), tz)
        from_text = f"{day} {a[:-3] if a[-2:] == b[-2:] else a}" if same_day else format_date_time(from_, tz)
        to_text = b if same_day else format_date_time(to, tz)
        base = text.fill(MOVE_COPY["askFrom"], coach=first_name(coach), whose=whose, title=title, **{"from": from_text}, to=to_text)
    if court:
        return f"{base} {text.fill(MOVE_COPY['courtAlso'], court=court)}"
    return base


async def record_moved_from(t: Db, starts: dict[str, datetime]) -> None:
    for session_id, moved_from in starts.items():
        await t.query(repo.RECORD_MOVED_FROM, [session_id, moved_from, list(OPEN_STATUSES)])


async def notify_session_moved(t: Db, session: SessionView, from_: datetime | None = None, court: str | None = None) -> int:
    if from_ is not None and clock.ms(as_dt(from_)) != clock.ms(as_dt(session["startsAt"])):
        await record_moved_from(t, {session["id"]: from_})
    await mark_moved_by_coach(t, [session["id"]])
    open_bookings = await t.query(repo.OPEN_WITH_MOVED_FROM, [session["id"], list(OPEN_STATUSES)])
    sent = 0
    for booking in open_bookings:
        if booking["status"] == "invited":
            continue
        ask = move_ask_text(
            session["providerName"],
            await whose_booking(t, booking),
            session["title"],
            booking["movedFrom"],
            as_dt(session["startsAt"]),
            session["timezone"],
            court,
        )
        await notify_booker(t, booking, "session.moved", text.fill(MOVE_COPY["movedTitle"], title=session["title"]), f"{ask} {MOVE_COPY['tapToAnswer']}")
        sent += 1
    if open_bookings:
        await t.query(repo.SYNC_MOVE_TIME, [session["id"], list(OPEN_STATUSES)])
    return sent


def court_ask_text(coach: str, whose: str, title: str, court: str) -> str:
    return text.fill(MOVE_COPY["courtAsk"], coach=first_name(coach), whose=whose, title=title, court=court)


async def notify_court_changed(t: Db, session: SessionView, court: str) -> int:
    await mark_moved_by_coach(t, [session["id"]])
    open_bookings = await t.query(repo.OPEN_WITH_MOVED_AT, [session["id"], list(OPEN_STATUSES)])
    court_sent = 0
    for booking in open_bookings:
        if booking["status"] == "invited":
            continue
        ask = court_ask_text(session["providerName"], await whose_booking(t, booking), session["title"], court)
        await notify_booker(t, booking, "session.moved", text.fill(MOVE_COPY["courtTitle"], title=session["title"]), f"{ask} {MOVE_COPY['tapToAnswer']}")
        court_sent += 1
    if open_bookings:
        await t.query(repo.SYNC_MOVE_COURT, [session["id"], list(OPEN_STATUSES)])
    return court_sent
