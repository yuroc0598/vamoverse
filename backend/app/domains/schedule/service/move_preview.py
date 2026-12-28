from __future__ import annotations

from collections.abc import Collection
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, Row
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


async def first_change(t: Db, offering_id: str, dates: list[Row], time_zone: str) -> str | None:
    if not dates:
        return None
    still = await t.query(repo.STILL_ON_SQL, [[dates[0]["id"]]])
    now = still or await t.query(repo.FIRST_NEW_SQL, [offering_id, clock.business_now(), [date["id"] for date in dates]])
    return change_text(dates[0]["startsAt"], now[0]["startsAt"], time_zone) if now and now[0]["startsAt"] != dates[0]["startsAt"] else None


async def concerned(t: Db, booked: list[Booked], place_changed: bool) -> tuple[list[Booked], set[str], str | None]:
    still = {row["id"]: row for row in await t.query(repo.STILL_ON_SQL, [list({b["sessionId"] for b in booked})])}
    gone = {b["sessionId"] for b in booked if b["sessionId"] not in still}
    moved = [b for b in booked if b["sessionId"] in still and still[b["sessionId"]]["startsAt"] != b["startsAt"]]
    longer = {b["sessionId"] for b in booked if b["sessionId"] in still and still[b["sessionId"]]["endsAt"] != b["endsAt"]}
    dates = {*gone, *longer, *(b["sessionId"] for b in moved)}
    change = change_text(moved[0]["startsAt"], still[moved[0]["sessionId"]]["startsAt"], moved[0]["timezone"]) if moved else None
    return [b for b in booked if place_changed or b["sessionId"] in dates], gone, change


def move_preview(booked: list[Booked], cancelled: Collection[str] = (), change: str | None = None, *, anyone: bool = False) -> MovePreview:
    staying = [b for b in booked if b["sessionId"] not in cancelled]
    names = _told_names(staying)
    card = _told_names([b for b in staying if b["paidByCard"]])
    gone = list({b["sessionId"]: b for b in booked if b["sessionId"] in cancelled}.values())
    nobody = None if booked or anyone else MOVE_COPY["noOneBooked"]
    dates = [ttime.format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None}) for b in gone]
    text = " ".join(
        [
            x
            for x in [
                f"{change}." if change else None,
                fill(MOVE_COPY["willBeTold"], names=fmt.name_list(names)) if names else nobody,
                fill(MOVE_COPY["paidByCard"], names=fmt.name_list(card)) if card else None,
                fill(MOVE_COPY["cantMove"], dates=fmt.name_list(dates), they="it’s" if len(dates) == 1 else "they’re") if dates else None,
            ]
            if x
        ]
    )
    return {"affected": [{"bookingId": b["bookingId"], "name": b["name"]} for b in booked], "paidByCard": card, "changeText": change, "text": text}
