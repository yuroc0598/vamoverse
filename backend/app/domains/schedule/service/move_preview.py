from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.schedule.repo import move_preview as repo
from app.domains.schedule.service.series_notice import clock_text
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import MOVE_COPY, WEEKDAY_LABELS

if TYPE_CHECKING:
    from app.domains.schedule.types import Booked, MovePreview

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


async def booked_in(t: Db, session_ids: list[str]) -> list[Booked]:
    return await t.query(repo.BOOKED_SQL, [session_ids, list(OPEN_STATUSES)])


def _told_names(booked: list[Booked]) -> list[str]:
    by_payer: dict[str, list[str]] = {}
    for b in booked:
        kids = by_payer.setdefault(b["payer"], [])
        if not b["self"] and first_name(b["name"]) not in kids:
            kids.append(first_name(b["name"]))
    return [f"{payer} ({fmt.name_list(kids)})" if kids else payer for payer, kids in by_payer.items()]


def _clock(at: datetime, time_zone: str) -> str:
    return clock_text(str(ttime.zoned_parts(at, time_zone)["time"]))


def change_text(from_: datetime, to: datetime, time_zone: str) -> str:
    def _day(at: datetime) -> str:
        return WEEKDAY_LABELS[int(str(ttime.zoned_parts(at, time_zone)["weekday"]))]

    def _full(at: datetime) -> str:
        p = ttime.zoned_parts(at, time_zone)
        day: str = str(p["date"])
        return f"{WEEKDAY_LABELS[int(str(p['weekday']))]}, {MONTHS[int(day[5:7]) - 1]} {int(day[8:10])} {_clock(at, time_zone)}"

    if str(ttime.zoned_parts(from_, time_zone)["date"]) == str(ttime.zoned_parts(to, time_zone)["date"]):
        return f"{_day(from_)} {_clock(from_, time_zone)} → {_clock(to, time_zone)}"
    return f"{_full(from_)} → {_full(to)}"


def move_preview(booked: list[Booked], cancelled_session_ids: list[str] | None = None, change: str | None = None) -> MovePreview:
    cancelled = cancelled_session_ids if cancelled_session_ids is not None else []
    names = _told_names(booked)
    card = _told_names([b for b in booked if b["paidByCard"]])
    gone = list({b["sessionId"]: b for b in booked if b["sessionId"] in cancelled}.values())
    dates = [ttime.format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None}) for b in gone]
    text = " ".join(
        [
            x
            for x in [
                f"{change}." if change else None,
                fill(MOVE_COPY["willBeTold"], names=fmt.name_list(names)) if names else MOVE_COPY["noOneBooked"],
                fill(MOVE_COPY["paidByCard"], names=fmt.name_list(card)) if card else None,
                fill(MOVE_COPY["cantMove"], dates=fmt.name_list(dates), they="it’s" if len(dates) == 1 else "they’re") if dates else None,
            ]
            if x
        ]
    )
    return {"affected": [{"bookingId": b["bookingId"], "name": b["name"]} for b in booked], "paidByCard": card, "changeText": change, "text": text}
