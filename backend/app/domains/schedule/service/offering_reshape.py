from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import json as codec
from app.core.db import maybe_one
from app.core.errors import fail
from app.core.text import fill
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo.status import OPEN_SQL, OPEN_STATUSES
from app.domains.bookings.service.allocation_holds import refresh_offer_deadlines
from app.domains.bookings.service.booking_updates import post_booking_moved_update
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.bookings.service.moves import mark_moved_by_coach, record_moved_from
from app.domains.bookings.service.placing import place_booking
from app.domains.bookings.service.records import lock_session
from app.domains.bookings.types import SeatAsk
from app.domains.chat.service.group_events import post_group_lesson_moved
from app.domains.schedule.repo import offering_edit as repo
from app.domains.schedule.repo.offerings import GENERATED_IDS_SQL
from app.domains.schedule.service.offering_move import move_public_series
from app.domains.schedule.service.offerings import generate_sessions, get_offering, students_of
from app.domains.schedule.service.overlap import check_holidays, check_overlaps
from app.domains.schedule.service.recurrence import GENERATION_HORIZON_DAYS
from app.domains.schedule.service.series_notice import (
    clock_text,
    days_text,
    families_of,
    lessons_noun,
    money_back_line,
    notify_families,
    notify_series,
    series_from,
    whose,
)
from app.shared import time as ttime
from app.shared.wording import BOOKING_COPY, SERIES_MOVE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.schedule.types import AdoptFresh, EndOnly, Family, MoveBooked, Offering, OverlapChoice, RebuildInvite, SessionView

_WITH = "with"


def _booked_by(player: Player) -> str:
    by = player["userId"] if player["userId"] is not None else player["guardianUserId"]
    assert by is not None
    return by


def _tag(value: str | None) -> str:
    return "null" if value is None else value


def _stays_today(was: datetime, now_at: datetime, tz: str) -> str:
    return f"Today’s lesson stays at {ttime.format_time(was, tz)} because {ttime.format_time(now_at, tz)} has already passed."


def _stays_taken(was: datetime, now_at: datetime, tz: str) -> str:
    day = ttime.format_date_time(was, tz, {"weekday": None, "hour": None, "minute": None})
    return f"{day} stays at {ttime.format_time(was, tz)} because {ttime.format_time(now_at, tz)} is already taken that day."


def _moved_title(who: dict[str, Any], new: Offering, days: str, from_: str | None) -> str:
    at = clock_text(new["startTime"])
    tail = f", from {from_}" if from_ else ""
    pending = " Still waiting for you to confirm." if who["pending"] else ""
    return f"{whose(who)} {days}{lessons_noun(new['kind'])} now start at {at}{tail}.{pending}"


def _fresh_title(who: dict[str, Any], new: Offering, first: SessionView, days: str, from_: str | None) -> str:
    at = clock_text(new["startTime"])
    tail = f", from {from_}" if from_ else ""
    count = fill(BOOKING_COPY["confirmAll"], n=who["count"])
    return f"{whose(who)} {lessons_noun(new['kind'])} {_WITH} {first['providerName']} are now {days}at {at}{tail}. {count}."


async def _move_booked(flow: MoveBooked) -> None:
    future = await flow.t.query(
        repo.future_sql(flow.from_start is not None),
        [flow.offering_id, clock.business_now(), flow.from_start] if flow.from_start is not None else [flow.offering_id, clock.business_now()],
    )
    moved: list[str] = []
    moved_from: dict[str, datetime] = {}
    for f in future:
        day = str(ttime.zoned_parts(f["startsAt"], flow.current["timezone"])["date"])
        starts_at = ttime.zoned_to_utc(day, flow.new["startTime"][:5], flow.current["timezone"])
        if clock.ms(starts_at) <= clock.ms(clock.business_now()):
            flow.notices.append(_stays_today(f["startsAt"], starts_at, flow.current["timezone"]))
            continue
        if clock.ms(starts_at) != clock.ms(f["startsAt"]) and await maybe_one(flow.t, repo.TAKEN_SQL, [flow.offering_id, starts_at, f["id"]]):
            flow.notices.append(_stays_taken(f["startsAt"], starts_at, flow.current["timezone"]))
            continue
        await flow.t.query(repo.UPDATE_MOVED_SQL, [f["id"], starts_at, starts_at + timedelta(milliseconds=flow.new["durationMinutes"] * 60_000)])
        moved.append(f["id"])
        moved_from[f["id"]] = f["startsAt"]
    await check_overlaps(flow.t, flow.provider_id, moved, flow.ch)
    await record_moved_from(flow.t, moved_from)
    await mark_moved_by_coach(flow.t, moved)
    if flow.new["capacity"] == 1:
        for id in moved:
            sess = await lock_session(flow.t, id)
            for b in await flow.t.query(repo.SESSION_BOOKINGS_SQL, [id, list(OPEN_STATUSES)]):
                await post_booking_moved_update(flow.t, b, sess, moved_from[id])
    for id in moved:
        await refresh_offer_deadlines(flow.t, await lock_session(flow.t, id))
    for id in moved:
        g = await maybe_one(flow.t, repo.MOVED_SESSION_SQL, [id])
        if g:
            await post_group_lesson_moved(flow.t, g, moved_from[id])
    ids = moved
    from_ = await series_from(flow.t, ids, flow.current["timezone"])
    days = f"{days_text(flow.new['repeatWeekdays'], False)} " if flow.new["repeatWeekdays"] else ""
    for uid in await notify_series(
        flow.t,
        ids,
        "session.moved",
        lambda who, _next=flow.new, _days=days, _from=from_: _moved_title(who, _next, _days, _from),
        f"Same days, new time. {SERIES_MOVE_COPY['cantMake']}",
        f"{flow.offering_id}:{flow.new['startTime']}:{_tag(from_)}",
    ):
        flow.told[uid] = None


async def _end_only(flow: EndOnly) -> None:
    students = await students_of(flow.t, flow.offering_id) if flow.current["visibility"] == "invite" else []
    cutoff = ttime.zoned_to_utc(ttime.add_days(flow.new["endDate"], 1), "00:00", flow.current["timezone"]) if flow.new["endDate"] else None
    if cutoff:
        after = [r["id"] for r in await flow.t.query(repo.CUTOFF_IDS_SQL, [flow.offering_id, cutoff, clock.business_now()])]
        families = await families_of(flow.t, after)
        for f in families:
            flow.told[f["userId"]] = None
        for id in after:
            res = await cancel_session(flow.t, flow.provider_id, id, None, quiet=True, by_series=True)
            flow.collect(res["effects"])
        last = await flow.t.query(repo.END_LAST_SQL, [flow.offering_id, clock.business_now()])
        if last[0]["startsAt"]:
            end_text = ttime.format_date_time(last[0]["startsAt"], flow.current["timezone"], {"hour": None, "minute": None})
        else:
            end_date = flow.new["endDate"]
            assert end_date is not None
            end_text = ttime.format_date_time(
                ttime.zoned_to_utc(end_date, "12:00", flow.current["timezone"]), flow.current["timezone"], {"hour": None, "minute": None}
            )
        days = f"{days_text(flow.new['repeatWeekdays'], False)} " if flow.new["repeatWeekdays"] else ""
        for f in families:
            await notify_families(
                flow.t,
                [f],
                "session.cancelled",
                lambda g, _days=days, _next=flow.new, _end=end_text: _end_title(g, _days, _next, _end),
                lambda g, _t=flow.t: money_back_line(_t, g),
                f"{flow.offering_id}:end:{_tag(flow.new['endDate'])}",
            )
    before = {r["id"] for r in await flow.t.query(repo.OFFERING_IDS_SQL, [flow.offering_id])}
    today = ttime.today_in(flow.current["timezone"], clock.business_now())
    regenerated = await get_offering(flow.t, flow.offering_id)
    assert regenerated is not None
    await generate_sessions(flow.t, regenerated, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), flow.skip_days)
    generated = [r["id"] for r in await flow.t.query(GENERATED_IDS_SQL, [flow.offering_id, clock.business_now()]) if r["id"] not in before]
    holiday_skipped = await check_holidays(flow.t, generated, flow.ch) if flow.new["repeatWeekdays"] else []
    fresh_choice: OverlapChoice = {**flow.ch, "events": True}
    skipped_added = await check_overlaps(flow.t, flow.provider_id, [id for id in generated if id not in holiday_skipped], fresh_choice)
    added = [id for id in generated if id not in skipped_added and id not in holiday_skipped]
    if added:
        for s in students:
            player = await get_player(flow.t, s["playerId"])
            assert player is not None
            for id in added:
                await place_booking(
                    flow.t,
                    ask=SeatAsk(session=await lock_session(flow.t, id), player=player, booked_by_user_id=_booked_by(player), by_provider=True, quiet=True),
                    use_credit=True,
                )
        first = await lock_session(flow.t, added[0])
        for uid in await notify_series(
            flow.t,
            added,
            "booking.invited",
            lambda who, _next=flow.new, _first=first: _end_invite_title(who, _next, _first, flow.current),
            fill(BOOKING_COPY["confirmAll"], n=len(added)) + ".",
            f"{flow.offering_id}:end:{_tag(flow.new['endDate'])}",
        ):
            flow.told[uid] = None


def _end_title(g: Family, days: str, new: Offering, end: str) -> str:
    n = len(g["bookingIds"])
    tail = "The lesson after that is cancelled." if n == 1 else f"The {n} lessons after that are cancelled."
    return f"{whose(g)} {days}{lessons_noun(new['kind'])} now end on {end}. {tail}"


def _end_invite_title(who: dict[str, Any], new: Offering, first: SessionView, current: Offering) -> str:
    through = ""
    if new["endDate"]:
        through = " through " + ttime.format_date_time(
            ttime.zoned_to_utc(new["endDate"], "12:00", current["timezone"]), current["timezone"], {"hour": None, "minute": None}
        )
    return f"{whose(who)} {lessons_noun(new['kind'])} {_WITH} {first['providerName']} now continue{through}."


async def _adopt_fresh(flow: AdoptFresh) -> None:
    students = await students_of(flow.t, flow.offering_id) if flow.current["visibility"] == "invite" else []
    moved = await move_public_series(flow.t, flow.provider_id, flow.current, flow.new, flow.skip_days, flow.ch)
    flow.collect(moved["effects"])
    for uid in moved["told"]:
        flow.told[uid] = None
    if not students or not moved["fresh"]:
        return
    for s in students:
        player = await get_player(flow.t, s["playerId"])
        assert player is not None
        for id in moved["fresh"]:
            await place_booking(
                flow.t,
                ask=SeatAsk(session=await lock_session(flow.t, id), player=player, booked_by_user_id=_booked_by(player), by_provider=True, quiet=True),
                use_credit=True,
            )
    first = await lock_session(flow.t, moved["fresh"][0])
    for uid in await notify_series(
        flow.t,
        moved["fresh"],
        "booking.invited",
        lambda who, _next=flow.new, _first=first: f"{whose(who)} {lessons_noun(_next['kind'])} {_WITH} {_first['providerName']} have new dates.",
        fill(BOOKING_COPY["confirmAll"], n=len(moved["fresh"])) + ".",
        f"{flow.offering_id}:added:{codec.text(flow.new['repeatWeekdays'])}:{flow.new['startTime']}",
    ):
        flow.told[uid] = None


async def _rebuild_invite(flow: RebuildInvite) -> None:
    students = await flow.t.query(repo.invite_students_sql(OPEN_SQL), [flow.offering_id, clock.business_now()])
    old = await flow.t.query(repo.OLD_IDS_SQL, [flow.offering_id, clock.business_now()])
    old_families = {f["userId"]: f for f in await families_of(flow.t, [o["id"] for o in old])}
    for o in old:
        res = await cancel_session(flow.t, flow.provider_id, o["id"], None, quiet=True, by_series=True)
        flow.collect(res["effects"])
    today = ttime.today_in(flow.current["timezone"], clock.business_now())
    regenerated = await get_offering(flow.t, flow.offering_id)
    assert regenerated is not None
    await generate_sessions(flow.t, regenerated, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), flow.skip_days)
    fresh = await flow.t.query(repo.FRESH_IDS_SQL, [flow.offering_id, clock.business_now()])
    generated_ids = [r["id"] for r in fresh]
    if not generated_ids:
        raise fail.bad_request("That schedule has no upcoming dates. Check the start date, days, and end date.", {"reason": "no_upcoming_dates"})
    fresh_choice: OverlapChoice = {**flow.ch, "events": True}
    skipped_fresh = await check_overlaps(flow.t, flow.provider_id, generated_ids, fresh_choice)
    fresh_ids = [id for id in generated_ids if id not in skipped_fresh]
    for s in students:
        player = await get_player(flow.t, s["playerId"])
        assert player is not None
        for id in fresh_ids:
            await place_booking(
                flow.t,
                ask=SeatAsk(session=await lock_session(flow.t, id), player=player, booked_by_user_id=_booked_by(player), by_provider=True, quiet=True),
                use_credit=True,
            )
    if fresh_ids:
        first = await lock_session(flow.t, fresh_ids[0])
        from_ = await series_from(flow.t, fresh_ids, flow.current["timezone"])
        days = f"on {days_text(flow.new['repeatWeekdays'], True)} " if flow.new["repeatWeekdays"] else ""

        async def _extra(user_id: str) -> str:
            return await money_back_line(flow.t, old_families[user_id]) if user_id in old_families else ""

        for uid in await notify_series(
            flow.t,
            fresh_ids,
            "session.moved",
            lambda who, _next=flow.new, _first=first, _days=days, _from=from_: _fresh_title(who, _next, _first, _days, _from),
            "The old times are cancelled.",
            f"{flow.offering_id}:{codec.text(flow.new['repeatWeekdays'])}:{flow.new['startTime']}:{_tag(from_)}",
            _extra,
        ):
            flow.told[uid] = None
