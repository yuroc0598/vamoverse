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
from app.domains.chat.service.group_events import post_group_court_changed
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.repo import offering_edit as repo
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
    from app.domains.schedule.types import Family, Occurrence, Offering, OverlapChoice, PublicSeriesMove
    from app.domains.settlement.types import Effects

_WITH = "with"

METHOD_HOW: dict[str, str] = {"card": "by card", "venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def _week_of(date: str) -> str:
    return ttime.add_days(date, -((ttime.weekday_of(date) + 6) % 7))


async def _load_move(
    t: Db, current: Offering, new: Offering, skip_days: set[str]
) -> tuple[list[dict[str, Any]], list[Occurrence], list[Family], dict[str, str]]:
    tz = current["timezone"]
    booked = await t.query(repo.booked_for_move_sql(OPEN_SQL), [current["id"], clock.business_now()])
    today = ttime.today_in(tz, clock.business_now())
    occurrences = [
        o
        for o in expand(to_spec(new), today, ttime.add_days(today, GENERATION_HORIZON_DAYS))
        if clock.ms(o["startsAt"]) > clock.ms(clock.business_now()) and ttime.zoned_parts(o["startsAt"], tz)["date"] not in skip_days
    ]
    if not occurrences:
        raise fail.bad_request("That schedule has no upcoming dates. Check the start date, days, and end date.", {"reason": "no_upcoming_dates"})
    families = await families_of(t, [b["id"] for b in booked])
    session_of = {r["bookingId"]: r["sessionId"] for r in await t.query(repo.SESSION_OF_SQL, [[b["id"] for b in booked]])}
    return booked, occurrences, families, session_of


async def _shift_booked(
    t: Db, provider_id: str, current: Offering, new: Offering, occurrences: list[Occurrence], booked: list[dict[str, Any]], choice: OverlapChoice
) -> tuple[dict[str, datetime], list[str], Effects]:
    tz = current["timezone"]
    effects: Effects = {"refunds": [], "charges": []}
    await t.query(repo.PRUNE_UNBOOKED_SQL, [current["id"], clock.business_now()])
    old_days = sorted(current["repeatWeekdays"] or [])
    used: set[int] = set()
    moved: dict[str, datetime] = {}
    cancelled: list[str] = []
    for b in booked:
        day = str(ttime.zoned_parts(b["startsAt"], tz)["date"])
        week = (
            [o for o in occurrences if _week_of(str(ttime.zoned_parts(o["startsAt"], tz)["date"])) == _week_of(day)]
            if new["repeatWeekdays"]
            else occurrences[:1]
        )
        weekday = ttime.weekday_of(day)
        position = max(0, old_days.index(weekday) if weekday in old_days else -1)
        candidates = [week[position] if position < len(week) else None, *week]
        target = next((o for o in candidates if o is not None and clock.ms(o["startsAt"]) not in used), None)
        if not target:
            cancelled.append(b["id"])
            continue
        used.add(clock.ms(target["startsAt"]))
        if clock.ms(target["startsAt"]) == clock.ms(b["startsAt"]):
            await t.query(repo.UPDATE_ENDS_SQL, [b["id"], target["endsAt"]])
            if clock.ms(target["endsAt"]) != clock.ms(b["endsAt"]):
                moved[b["id"]] = target["startsAt"]
            continue
        await t.query(repo.UPDATE_MOVED_SQL, [b["id"], target["startsAt"], target["endsAt"]])
        moved[b["id"]] = target["startsAt"]
    for id in cancelled:
        res = await cancel_session(t, provider_id, id, None, quiet=True, by_series=True)
        effects["refunds"].extend(res["effects"]["refunds"])
        effects["charges"].extend(res["effects"]["charges"])
    if moved:
        await check_overlaps(t, provider_id, list(moved.keys()), choice)
    await record_moved_from(t, {b["id"]: b["startsAt"] for b in booked if b["id"] in moved and clock.ms(b["startsAt"]) != clock.ms(moved[b["id"]])})
    await mark_moved_by_coach(t, list(moved.keys()))
    for id in moved:
        await refresh_offer_deadlines(t, await lock_session(t, id))
    return moved, cancelled, effects


async def _tell_move(
    t: Db,
    current: Offering,
    new: Offering,
    families: list[Family],
    booked: list[dict[str, Any]],
    session_of: dict[str, str],
    moved: dict[str, datetime],
    cancelled: list[str],
) -> list[str]:
    tz = current["timezone"]

    def _fmt(at: datetime) -> str:
        return ttime.format_date_time(at, tz, {"hour": None, "minute": None})

    told: list[str] = []
    for f in families:
        mine = [session_of[id] for id in f["bookingIds"] if session_of.get(id)]
        moved_mine: list[Any] = [moved[id] for id in mine if id in moved]
        cancelled_mine = [id for id in f["bookingIds"] if session_of.get(id) in cancelled]
        if not moved_mine and not cancelled_mine:
            continue
        if new["repeatWeekdays"]:
            head = fill(SERIES_MOVE_COPY["weeklyTitle"], days=days_text(new["repeatWeekdays"], True), time=clock_text(new["startTime"]))
        else:
            head = fill(SERIES_MOVE_COPY["onceTitle"], when=ttime.format_date_time(moved_mine[0] if moved_mine else clock.now(), tz))
        cancelled_dates: list[Any] = [b["startsAt"] for b in booked if any(session_of.get(id) == b["id"] for id in cancelled_mine)]
        body = " ".join(
            [
                x
                for x in [
                    fill(SERIES_MOVE_COPY["newDates"], dates=_fmt(moved_mine[0]) if len(moved_mine) == 1 else ttime.dates_list(moved_mine, tz))
                    if new["repeatWeekdays"] and moved_mine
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
        told.append(f["userId"])
    return told


async def move_public_series(t: Db, provider_id: str, current: Offering, new: Offering, skip_days: set[str], choice: OverlapChoice) -> PublicSeriesMove:
    tz = current["timezone"]
    booked, occurrences, families, session_of = await _load_move(t, current, new, skip_days)
    moved, cancelled, effects = await _shift_booked(t, provider_id, current, new, occurrences, booked, choice)
    regenerated = await get_offering(t, current["id"])
    assert regenerated is not None
    today = ttime.today_in(tz, clock.business_now())
    await generate_sessions(t, regenerated, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), skip_days)
    fresh = [r["id"] for r in await t.query(repo.FRESH_UNBOOKED_SQL, [current["id"], clock.business_now()])]
    skipped_fresh = await check_overlaps(t, provider_id, fresh, cast("OverlapChoice", {**choice, "events": True}))
    told = await _tell_move(t, current, new, families, booked, session_of, moved, cancelled)
    return {"effects": effects, "told": told, "fresh": [id for id in fresh if id not in skipped_fresh]}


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
