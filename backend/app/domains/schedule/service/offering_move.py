from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core import json as codec
from app.core.db import Db
from app.core.errors import fail
from app.core.text import fill, fill_all, trim
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.bookings.service.allocation_holds import refresh_offer_deadlines
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.moves import mark_moved_by_coach, record_moved_from
from app.domains.bookings.service.records import lock_session
from app.domains.bookings.service.request_offers import check_midnight
from app.domains.chat.service.group_events import post_group_court_changed
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.repo import offering_edit as repo
from app.domains.schedule.repo.commands import CANCEL_SERIES_SQL
from app.domains.schedule.service.offering_dates import place_dates, stuck_line
from app.domains.schedule.service.offerings import generate_sessions, get_offering, to_spec
from app.domains.schedule.service.overlap import check_overlaps
from app.domains.schedule.service.recurrence import GENERATION_HORIZON_DAYS, expand
from app.domains.schedule.service.series_notice import (
    clock_text,
    days_text,
    families_of,
    lessons_noun,
    money_back_line,
    notify_families,
    series_from,
    whose,
)
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import PAY_METHOD_LABELS, SERIES_MOVE_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import Family, Occurrence, Offering, OverlapChoice, PlacedDate, PublicSeriesMove, SeriesDate
    from app.domains.settlement.types import Effects

_WITH = "with"

METHOD_HOW: dict[str, str] = {"card": "by card", "venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def _day_in(at: datetime, tz: str) -> str:
    return str(ttime.zoned_parts(at, tz)["date"])


async def _load_move(t: Db, current: Offering, new: Offering) -> tuple[list[SeriesDate], list[Occurrence], list[Family], dict[str, str]]:
    dates = await t.query(repo.dates_sql(OPEN_SQL), [current["id"], clock.business_now()])
    today = ttime.today_in(current["timezone"], clock.business_now())
    coming = [
        slot
        for slot in expand(to_spec(new), today, ttime.add_days(today, GENERATION_HORIZON_DAYS))
        if clock.ms(slot["startsAt"]) > clock.ms(clock.business_now())
    ]
    booked = [date["id"] for date in dates if date["booked"]]
    session_of = {r["bookingId"]: r["sessionId"] for r in await t.query(repo.SESSION_OF_SQL, [booked])}
    return dates, coming, await families_of(t, booked), session_of


async def _take_out(t: Db, provider_id: str, gone: list[SeriesDate]) -> tuple[list[str], Effects]:
    effects: Effects = {"refunds": [], "charges": []}
    cancelled = [date["id"] for date in gone if date["booked"]]
    for id in cancelled:
        res = await cancel_session(t, provider_id, id, None, quiet=True, by_series=True)
        effects["refunds"].extend(res["effects"]["refunds"])
        effects["charges"].extend(res["effects"]["charges"])
    empty = [date["id"] for date in gone if not date["booked"]]
    await t.query(repo.DROP_UNBOOKED_SQL, [empty])
    await t.query(CANCEL_SERIES_SQL, [empty])
    return cancelled, effects


async def _shift_dates(t: Db, dates: list[SeriesDate], placed: dict[str, PlacedDate], tz: str) -> dict[str, datetime]:
    before = {date["id"]: date for date in dates}
    moving = [id for id, date in placed.items() if clock.ms(date["startsAt"]) != clock.ms(before[id]["startsAt"])]
    longer = [id for id, date in placed.items() if clock.ms(date["endsAt"]) != clock.ms(before[id]["endsAt"])]
    await t.query(repo.OUT_OF_THE_WAY_SQL, [moving])
    for id in dict.fromkeys([*moving, *longer]):
        date = placed[id]
        check_midnight(date["startsAt"], date["endsAt"], tz)
        await t.query(repo.PLACE_DATE_SQL, [id, date["startsAt"], date["endsAt"], date["originalStartsAt"], date["detached"]])
    moved = {id: date["startsAt"] for id, date in placed.items() if before[id]["booked"] and id in {*moving, *longer}}
    await record_moved_from(t, {id: before[id]["startsAt"] for id in moved if id in moving})
    await mark_moved_by_coach(t, list(moved.keys()))
    for id in moved:
        await refresh_offer_deadlines(t, await lock_session(t, id))
    return moved


def _new_dates(dates: list[datetime], new: Offering, tz: str) -> str:
    if any(str(ttime.zoned_parts(at, tz)["time"]) != new["startTime"][:5] for at in dates):
        return fmt.name_list([ttime.format_date_time(at, tz) for at in dates])
    return ttime.format_date_time(dates[0], tz, {"hour": None, "minute": None}) if len(dates) == 1 else ttime.dates_list([*dates], tz)


async def _tell_move(
    t: Db,
    current: Offering,
    new: Offering,
    families: list[Family],
    dates: list[SeriesDate],
    session_of: dict[str, str],
    moved: dict[str, datetime],
    cancelled: list[str],
) -> dict[str, bool]:
    tz = current["timezone"]

    def _fmt(at: datetime) -> str:
        return ttime.format_date_time(at, tz, {"hour": None, "minute": None})

    told: dict[str, bool] = {}
    for f in families:
        mine = [session_of[id] for id in f["bookingIds"] if session_of.get(id)]
        moved_mine: list[Any] = [moved[id] for id in mine if id in moved]
        cancelled_mine = [id for id in f["bookingIds"] if session_of.get(id) in cancelled]
        if not moved_mine and not cancelled_mine:
            continue
        if new["repeatWeekdays"]:
            head = fill(SERIES_MOVE_COPY["weeklyTitle"], days=days_text(new["repeatWeekdays"], True), time=clock_text(new["startTime"]))
        else:
            its_date = ttime.zoned_to_utc(new["startDate"], new["startTime"][:5], tz)
            head = fill(SERIES_MOVE_COPY["onceTitle"], when=ttime.format_date_time(moved_mine[0] if moved_mine else its_date, tz))
        cancelled_dates: list[Any] = [b["startsAt"] for b in dates if any(session_of.get(id) == b["id"] for id in cancelled_mine)]
        body = " ".join(
            [
                x
                for x in [
                    fill(SERIES_MOVE_COPY["newDates"], dates=_new_dates(moved_mine, new, tz))
                    if moved_mine and (new["repeatWeekdays"] or len(moved_mine) > 1)
                    else "",
                    fill(SERIES_MOVE_COPY["cancelledOne"], date=_fmt(cancelled_dates[0]))
                    if len(cancelled_dates) == 1
                    else fill(SERIES_MOVE_COPY["cancelledMany"], dates=ttime.dates_list(cancelled_dates, tz))
                    if cancelled_dates
                    else "",
                    await money_back_line(t, {**f, "bookingIds": cancelled_mine}) if cancelled_mine else "",
                    fill(SERIES_MOVE_COPY["duration"], n=new["durationMinutes"]) if moved_mine and new["durationMinutes"] != current["durationMinutes"] else "",
                    SERIES_MOVE_COPY["cantMake"] if moved_mine else "",
                ]
                if x
            ]
        )

        async def _body(_f: Any, _text: str = body) -> str:
            return _text

        await notify_families(
            t,
            [f],
            "session.moved" if moved_mine else "session.cancelled",
            lambda g, _next=new, _head=head: f"{whose(g)} {lessons_noun(_next['kind'])} {_WITH} {g['providerName']} {_head}",
            _body,
            f"{current['id']}:move:{codec.text(new['repeatWeekdays'])}:{new['startTime']}:{new['startDate']}",
        )
        told[f["userId"]] = bool(moved_mine)
    return told


async def move_public_series(t: Db, provider_id: str, current: Offering, new: Offering, skip_days: set[str], choice: OverlapChoice) -> PublicSeriesMove:
    tz, now = current["timezone"], clock.business_now()
    dates, coming, families, session_of = await _load_move(t, current, new)
    placed, stuck = place_dates(current, new, [slot for slot in coming if _day_in(slot["startsAt"], tz) not in skip_days], dates, now)
    if not coming and (not dates or len(placed) < len(dates)):
        raise fail.bad_request("That schedule has no upcoming dates. Check the start date, days, and end date.", {"reason": "no_upcoming_dates"})
    cancelled, effects = await _take_out(t, provider_id, [date for date in dates if date["id"] not in placed])
    moved = await _shift_dates(t, dates, placed, tz)
    regenerated = await get_offering(t, current["id"])
    assert regenerated is not None
    today = ttime.today_in(tz, now)
    kept_days = {_day_in(date["startsAt"], tz) for date in placed.values()}
    await generate_sessions(t, regenerated, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), skip_days | kept_days)
    idle = await t.query(repo.idle_sql(OPEN_SQL), [current["id"], now])
    skipped = await check_overlaps(t, provider_id, [date["id"] for date in idle], cast("OverlapChoice", {**choice, "events": True}), list(moved))
    await t.query(CANCEL_SERIES_SQL, [skipped])
    told = await _tell_move(t, current, new, families, dates, session_of, moved, cancelled)
    return {
        "effects": effects,
        "told": told,
        "fresh": [date["id"] for date in idle if not date["hadBookings"] and date["id"] not in skipped],
        "notices": [stuck_line(date["startsAt"], stuck[date["id"]], now, tz) for date in dates if date["id"] in stuck],
    }


async def place_text(t: Db, o: Mapping[str, Any]) -> str:
    court: str | None = None
    if o["courtId"]:
        rows = await t.query(repo.COURT_NAME_SQL, [o["courtId"]])
        court = rows[0]["name"] if rows else None
    return " · ".join([x for x in [o["locationName"] or court, o["locationNote"]] if x]) or SERIES_MOVE_COPY["noPlace"]


async def post_group_court_changed_for_offering(t: Db, provider_id: str, offering_id: str, new: Offering) -> None:
    rows = await t.query(repo.first_booked_session_sql(OPEN_SQL), [offering_id, clock.business_now()])
    if not rows:
        return
    sess = rows[0]
    court_rows = await t.query(repo.COURT_OF_SQL, [new["courtId"], provider_id])
    court = court_rows[0]["name"] if court_rows else None
    place = await place_text(t, new)
    if not court or not place:
        return
    coach_rows = await t.query(repo.COACH_NAME_SQL, [provider_id])
    if not coach_rows or not coach_rows[0]["name"]:
        return
    await post_group_court_changed(
        t,
        {
            "id": sess["id"],
            "offeringId": offering_id,
            "title": new["title"],
            "providerName": coach_rows[0]["name"],
            "timezone": new["timezone"],
            "startsAt": sess["startsAt"],
        },
        court,
        place,
        offering_wide=True,
    )


async def tell_place(t: Db, offering_id: str, new: Offering, new_place: bool) -> list[str]:
    ids = [r["id"] for r in await t.query(repo.booked_ids_sql(OPEN_SQL), [offering_id, clock.business_now()])]
    if not ids:
        return []
    if new_place:
        await mark_moved_by_coach(t, ids)
    families = await families_of(t, ids)
    place = await place_text(t, new)
    from_ = await series_from(t, ids, new["timezone"])

    async def _body() -> str:
        return " ".join(
            [x for x in [(fill(SERIES_MOVE_COPY["placeFrom"], date=from_) if from_ else ""), (SERIES_MOVE_COPY["cantMake"] if new_place else "")] if x]
        )

    await notify_families(
        t,
        families,
        "session.moved",
        lambda f, _next=new, _place=place: fill(
            SERIES_MOVE_COPY["placeTitle"],
            whose=whose(f),
            lessons=lessons_noun(_next["kind"]),
            coach=f["providerName"],
            place=_place,
        ),
        lambda _f: _body(),
        f"{offering_id}:place:{place}",
    )
    return [f["userId"] for f in families]


async def tell_methods_gone(t: Db, offering_id: str, gone: Sequence[str], new: Offering) -> list[str]:
    rows = await t.query(repo.METHOD_ROWS_SQL, [offering_id, gone])
    how = fmt.name_list([METHOD_HOW[m] for m in new["methods"]], "or")
    for r in rows:
        await enqueue(
            t,
            {
                "userId": r["userId"],
                "kind": "session.moved",
                "link": booking_path(r["bookingId"]),
                "dedupeKey": f"methods:{offering_id}:{','.join(gone)}:{r['userId']}",
                "title": fill(SERIES_MOVE_COPY["methodGoneTitle"], title=new["title"]),
                "body": fill_all(
                    SERIES_MOVE_COPY["methodGoneBody"] if new["methods"] else SERIES_MOVE_COPY["methodGoneNone"],
                    how=how,
                    coach=first_name(r["coach"]),
                    methods=fmt.name_list([PAY_METHOD_LABELS[m] for m in gone], "or"),
                ),
            },
        )
    return [r["userId"] for r in rows]


async def merge_save_notices(t: Db, offering_id: str, since: datetime) -> None:
    rows = await t.query(repo.SINCE_NOTICES_SQL, [f"series:{offering_id}:%", f"methods:{offering_id}:%", since])
    by_user: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        by_user.setdefault(r["userId"], []).append(r)
    for lst in by_user.values():
        if len(lst) < 2:
            continue
        lst.sort(key=lambda r: r["dedupe"].startswith("methods:"))
        first, rest = lst[0], lst[1:]
        parts = " ".join([first["body"], *[r["body"] if r["dedupe"].startswith("methods:") else f"{r['title']} {r['body']}" for r in rest]])
        has_cant_make = SERIES_MOVE_COPY["cantMake"] in parts
        sentences = list(dict.fromkeys(trim(x) for x in re.split(r"(?<=[.?!])\s+", parts.replace(SERIES_MOVE_COPY["cantMake"], " ")) if trim(x)))
        body = " ".join([*sentences, *([SERIES_MOVE_COPY["cantMake"]] if has_cant_make else [])])
        await t.query(repo.SET_NOTICE_BODY_SQL, [first["id"], body])
        await t.query(repo.DELETE_NOTICES_SQL, [[r["id"] for r in rest]])
