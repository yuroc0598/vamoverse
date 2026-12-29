from __future__ import annotations

from datetime import date, timedelta
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, dry_run, maybe_one, tx
from app.core.errors import fail
from app.core.numbers import round_half_up
from app.domains.bookings.repo.status import OPEN_SQL, OPEN_STATUSES
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.allocation_holds import refresh_offer_deadlines
from app.domains.bookings.service.booking_updates import post_booking_moved_update
from app.domains.bookings.service.moves import notify_court_changed, notify_session_moved
from app.domains.bookings.service.place_moved import record_new_place
from app.domains.bookings.service.records import lock_session
from app.domains.bookings.service.request_offers import check_midnight
from app.domains.bookings.service.waitlist_preview import moving_in
from app.domains.chat.service.group_events import post_group_court_changed, post_group_lesson_moved
from app.domains.coaches.service.courts import get_court
from app.domains.schedule.repo import commands as command_repo
from app.domains.schedule.repo import session_edit as repo
from app.domains.schedule.service.move_preview import booked_in, change_text, move_preview
from app.domains.schedule.service.offerings import LEVEL_RANGES, days_taken_out, generate_sessions, get_offering, require_own_offering
from app.domains.schedule.service.overlap import check_overlaps
from app.domains.schedule.service.recurrence import GENERATION_HORIZON_DAYS
from app.domains.schedule.service.sessions import get_session, require_own_session
from app.shared import time as ttime
from app.shared.wording import ERROR_REASONS, MOVE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import MovingIn
    from app.domains.schedule.schemas import MoveSession, UpdateSession
    from app.domains.schedule.types import (
        AppliedSessionChange,
        MovePreview,
        Offering,
        OverlapChoice,
        SeriesRemoved,
        SessionEditResult,
        SessionView,
    )


async def _require_open_session(db: Db, session_id: str) -> None:
    if await maybe_one(db, repo.OPEN_BOOKING_SQL, [session_id, list(OPEN_STATUSES)]):
        raise fail.conflict("This session has bookings, so its court and repeat can’t be changed here.", {"reason": "has_bookings"})


async def _require_open_series(db: Db, offering_id: str) -> None:
    booked = await db.query(repo.booked_series_sql(OPEN_SQL), [offering_id, clock.business_now()])
    if booked:
        raise fail.conflict("This series has bookings, so its repeat can’t be changed here.", {"reason": "series_has_bookings", "count": len(booked)})


async def _prepare_session_edit(db: Db, provider_id: str, session_id: str, changes: UpdateSession) -> tuple[SessionView, Offering | None, bool, bool]:
    current = await require_own_session(db, provider_id, session_id)
    if current["status"] != "scheduled":
        raise fail.conflict("This session is no longer scheduled.")
    if clock.ms(current["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("This session has started, so it can’t be changed.", {"reason": "session_started"})
    if changes.price_cents and not current["methods"]:
        raise fail.bad_request("Choose the ways to pay for the series first.", {"reason": "no_payment_method"})
    if changes.price_cents == 0 and current["methods"]:
        raise fail.bad_request(ERROR_REASONS["price_required"], {"reason": "price_required"})
    if "repeat" in changes.model_fields_set:
        if current["seatsTaken"] > 0:
            raise fail.conflict("This session has bookings, so its court and repeat can’t be changed here.", {"reason": "has_bookings"})
        await _require_open_session(db, current["id"])
    place_or_repeat = "court_id" in changes.model_fields_set or "location_name" in changes.model_fields_set or "repeat" in changes.model_fields_set
    offering = await require_own_offering(db, provider_id, current["offeringId"]) if place_or_repeat else None
    open_bookings = (
        bool(await maybe_one(db, repo.OPEN_BOOKING_SQL, [current["id"], list(OPEN_STATUSES)]))
        if "court_id" in changes.model_fields_set or "location_name" in changes.model_fields_set
        else False
    )
    if "court_id" in changes.model_fields_set:
        assert offering is not None
        court_id = changes.court_id
        assert court_id is not None
        if not await get_court(db, provider_id, court_id):
            raise fail.not_found("Court")
        if not open_bookings and offering["courtId"] != court_id:
            await db.query(repo.SET_OFFERING_COURT_SQL, [offering["id"], court_id])
    if "location_name" in changes.model_fields_set and not open_bookings:
        assert offering is not None
        await db.query(repo.SET_OFFERING_LOCATION_SQL, [offering["id"], changes.location_name])
    court_changed = bool(
        "court_id" in changes.model_fields_set
        and open_bookings
        and changes.court_id != (current["courtId"] if current["courtId"] is not None else (offering["courtId"] if offering else None))
    )
    return current, offering, open_bookings, court_changed


async def _switch_repeat(db: Db, offering: Offering, current: SessionView, repeat: str) -> None:
    if offering["slotsPerDay"] != 1:
        raise fail.bad_request("Only single sessions can change repeat here.", {"reason": "series_not_supported"})
    was = "every_week" if offering["repeatWeekdays"] else "once"
    if repeat == was:
        return
    await _require_open_series(db, offering["id"])
    if repeat == "every_week":
        every = ttime.zoned_parts(current["startsAt"], offering["timezone"])
        every_date = str(every["date"])
        every_time = str(every["time"])
        weekday = date(int(every_date[0:4]), int(every_date[5:7]), int(every_date[8:10])).isoweekday() % 7
        left_out = await days_taken_out(db, offering)
        await db.query(repo.SET_WEEKLY_SQL, [offering["id"], [weekday], every_date, every_time[:5]])
        next = await get_offering(db, offering["id"])
        assert next is not None
        today = ttime.today_in(next["timezone"], clock.business_now())
        created = await generate_sessions(db, next, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), left_out)
        if not created:
            raise fail.bad_request("That schedule has no upcoming dates. Check the start date and end date.", {"reason": "no_upcoming_dates"})
    else:
        await db.query(repo.CANCEL_FUTURE_SQL, [offering["id"], current["id"], clock.business_now()])
        await db.query(repo.CLEAR_REPEAT_SQL, [offering["id"]])


def _move_bounds(current: SessionView, changes: UpdateSession) -> tuple[Any, Any, bool]:
    given = changes.model_fields_set
    local = ttime.zoned_parts(current["startsAt"], current["timezone"])
    starts_at = ttime.zoned_to_utc(
        changes.date if "date" in given and changes.date is not None else str(local["date"]),
        changes.start_time if "start_time" in given and changes.start_time is not None else str(local["time"]),
        current["timezone"],
    )
    duration = (
        changes.duration_minutes
        if "duration_minutes" in given and changes.duration_minutes is not None
        else round_half_up((clock.ms(current["endsAt"]) - clock.ms(current["startsAt"])) / 60_000)
    )
    ends_at = starts_at + timedelta(milliseconds=duration * 60_000)
    moved = clock.ms(starts_at) != clock.ms(current["startsAt"]) or clock.ms(ends_at) != clock.ms(current["endsAt"])
    return starts_at, ends_at, moved


def _validate_session_level_age(current: SessionView, changes: UpdateSession) -> None:
    given = changes.model_fields_set
    if not any(f in given for f in ("level_system", "level_min", "level_max", "level_tiers", "age_min", "age_max")):
        return

    def eff(field: str, key: str) -> Any:
        value = getattr(changes, field)
        return value if field in given and value is not None else current[key]

    eff_system = eff("level_system", "levelSystem")
    eff_min = eff("level_min", "levelMin")
    eff_max = eff("level_max", "levelMax")
    eff_amin = eff("age_min", "ageMin")
    eff_amax = eff("age_max", "ageMax")
    if eff_system:
        lo, hi = LEVEL_RANGES[eff_system]
        for v in (eff_min, eff_max):
            if v is not None and (v < lo or v > hi):
                raise fail.bad_request(f"{eff_system.upper()} levels run {lo}–{hi}.")
        if eff_min is not None and eff_max is not None and eff_min > eff_max:
            raise fail.bad_request("Minimum level is above the maximum.")
    elif eff_min is not None or eff_max is not None:
        raise fail.bad_request("Choose a rating system for the level range.")
    if eff_amin is not None and eff_amax is not None and eff_amin > eff_amax:
        raise fail.bad_request("Minimum age is above the maximum.")


async def update_session(db: Db, provider_id: str, session_id: str, changes: UpdateSession, *, allow_move: bool | None = None) -> SessionEditResult:
    current, offering, open_bookings, court_changed = await _prepare_session_edit(db, provider_id, session_id, changes)
    given = changes.model_fields_set
    if "repeat" in given:
        assert offering is not None
        assert changes.repeat is not None
        await _switch_repeat(db, offering, current, changes.repeat)
    starts_at, ends_at, moved = _move_bounds(current, changes)
    if moved and clock.ms(starts_at) <= clock.ms(clock.business_now()):
        raise fail.bad_request("Pick a time in the future.")
    if moved:
        check_midnight(starts_at, ends_at, current["timezone"])
    if moved and not allow_move and await maybe_one(db, repo.OPEN_BOOKING_SQL, [current["id"], list(OPEN_STATUSES)]):
        raise fail.conflict(MOVE_COPY["needPreview"], {"reason": "move_needed", "preview": "session", "id": current["id"]})
    if moved and await maybe_one(db, repo.TAKEN_AT_SQL, [current["offeringId"], starts_at, current["id"]]):
        raise fail.conflict("This series already has a session at that time.", {"reason": "series_time_taken"})
    versioned_limit = "capacity" in given and changes.capacity is not None and bool(getattr(changes, "version", None))
    if (
        "capacity" in given
        and changes.capacity is not None
        and changes.capacity < current["capacity"]
        and changes.capacity < current["seatsTaken"]
        and not versioned_limit
    ):
        raise fail.conflict(f"{current['seatsTaken']} players are booked; the limit can’t go below that.", {"reason": "capacity_below_taken"})
    if any(f in given for f in ("level_system", "level_min", "level_max", "level_tiers", "age_min", "age_max")):
        _validate_session_level_age(current, changes)
    await db.query(
        repo.UPDATE_SESSION_SQL,
        [
            current["id"],
            starts_at,
            ends_at,
            changes.capacity if "capacity" in given and not versioned_limit else None,
            changes.price_cents if "price_cents" in given else None,
            "note" in given,
            changes.note if "note" in given else None,
            changes.court_status if "court_status" in given else None,
            "court_confirmation" in given,
            changes.court_confirmation if "court_confirmation" in given else None,
            "court_id" in given and open_bookings,
            changes.court_id if "court_id" in given else None,
            "location_name" in given and (changes.location_name is None or open_bookings),
            changes.location_name if "location_name" in given else None,
            "level_system" in given,
            changes.level_system if "level_system" in given else None,
            "level_min" in given,
            changes.level_min if "level_min" in given else None,
            "level_max" in given,
            changes.level_max if "level_max" in given else None,
            "level_tiers" in given,
            changes.level_tiers if "level_tiers" in given else None,
            "age_min" in given,
            changes.age_min if "age_min" in given else None,
            "age_max" in given,
            changes.age_max if "age_max" in given else None,
            "court_id" in given,
        ],
    )
    state = (await maybe_one(db, repo.OFFERING_STATE_SQL, [current["offeringId"]])) or {}
    future_sessions = (await db.query(repo.FUTURE_COUNT_SQL, [current["offeringId"], clock.business_now()]))[0]["n"]
    session = await get_session(db, current["id"])
    assert session is not None
    return {
        "session": session,
        "moved": moved,
        "courtChanged": court_changed,
        "repeat": "every_week" if state.get("repeatWeekdays") else "once",
        "futureSessions": future_sessions,
        "courtId": state.get("courtId"),
    }


async def remove_series(db: Db, provider_id: str, session_id: str) -> SeriesRemoved:
    current = await require_own_session(db, provider_id, session_id)
    if current["status"] != "scheduled":
        raise fail.conflict("This session is no longer scheduled.")
    if clock.ms(current["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("This session has started, so its series can’t be removed.", {"reason": "session_started"})
    await _require_open_session(db, current["id"])
    future = await db.query(repo.FUTURE_IDS_SQL, [current["offeringId"], clock.business_now()])
    if not future:
        raise fail.conflict("There are no future weeks left to remove.", {"reason": "nothing_future"})
    await _require_open_series(db, current["offeringId"])
    async with tx() as t:
        await t.query(repo.REMOVE_FUTURE_SQL, [current["offeringId"], clock.business_now()])
        await t.query(repo.CLEAR_REPEAT_SQL, [current["offeringId"]])
    return {"offeringId": current["offeringId"], "cancelledIds": [f["id"] for f in future]}


async def apply_session_update(t: Db, provider_id: str, session_id: str, changes: UpdateSession, *, allow_move: bool | None = None) -> AppliedSessionChange:
    given = changes.model_fields_set
    before = await lock_session(t, session_id)
    result = await update_session(t, provider_id, session_id, changes, allow_move=allow_move)
    if result["moved"]:
        recheck: OverlapChoice = {
            "allowOverlap": changes.allow_overlap,
            "removeEmpty": changes.remove_empty,
        }
        await check_overlaps(t, provider_id, [result["session"]["id"]], recheck)
    if result["moved"]:
        await refresh_offer_deadlines(t, result["session"])
    combined_court = None
    if result["moved"] and result["courtChanged"] and "court_id" in given and changes.court_id:
        court = await get_court(t, provider_id, changes.court_id)
        combined_court = (court["name"] if court else None) or result["session"]["locationName"]
    notified = await notify_session_moved(t, result["session"], before["startsAt"], combined_court) if result["moved"] else 0
    if result["moved"] and result["courtChanged"]:
        await t.query(command_repo.MOVE_COURT_SQL, [result["session"]["id"], list(OPEN_STATUSES)])
    if result["moved"]:
        await post_group_lesson_moved(t, result["session"], before["startsAt"])
    court_notified = 0
    if result["courtChanged"] and not result["moved"] and "court_id" in given and changes.court_id:
        court = await get_court(t, provider_id, changes.court_id)
        name = (court["name"] if court else None) or result["session"]["locationName"] or "a new court"
        court_notified = await notify_court_changed(t, result["session"], name)
        await record_new_place(t, provider_id, [before])
        place = " · ".join([x for x in [result["session"]["locationName"] or name, result["session"]["locationNote"]] if x]) or name
        await post_group_court_changed(
            t,
            {
                "id": result["session"]["id"],
                "offeringId": result["session"]["offeringId"],
                "title": result["session"]["title"],
                "providerName": result["session"]["providerName"],
                "timezone": result["session"]["timezone"],
                "startsAt": result["session"]["startsAt"],
            },
            name,
            place,
        )
    if result["moved"] and result["session"]["capacity"] == 1:
        moved = await t.query(command_repo.MOVED_BOOKINGS_SQL, [result["session"]["id"], list(OPEN_STATUSES)])
        moved_session: dict[str, Any] = dict(result["session"])
        for b in moved:
            await post_booking_moved_update(t, b, moved_session, before["startsAt"])
    if "capacity" in given and changes.capacity is not None and bool(getattr(changes, "version", None)):
        from app.domains.bookings.service.request_offers import apply_limit_with_waitlist

        limit_save = await apply_limit_with_waitlist(t, session_id, changes.capacity, changes.version)
        refreshed = await get_session(t, session_id)
        assert refreshed is not None
        result = {**result, "session": refreshed, "limitSave": limit_save}
        return cast("AppliedSessionChange", {**result, "notified": notified + court_notified})
    if "capacity" in given:
        await promote_waitlist(t, await lock_session(t, session_id))
    return {**result, "notified": notified + court_notified}


async def update_session_flow(provider_id: str, session_id: str, changes: UpdateSession, *, allow_move: bool | None = None) -> AppliedSessionChange:
    async with tx() as t:
        return await apply_session_update(t, provider_id, session_id, changes, allow_move=allow_move)


async def preview_session_update(db: Db, provider_id: str, session_id: str, changes: UpdateSession) -> MovingIn:
    await require_own_session(db, provider_id, session_id)

    async def _run(t: Db) -> MovingIn:
        before = await t.query(command_repo.WAITLIST_BEFORE_SQL, [session_id])
        await apply_session_update(t, provider_id, session_id, changes, allow_move=True)
        return await moving_in(t, "bookings", before)

    return await dry_run(_run)


async def preview_session_move(db: Db, provider_id: str, session_id: str, changes: MoveSession) -> MovePreview:
    await require_own_session(db, provider_id, session_id)

    async def _run(t: Db) -> MovePreview:
        booked = await booked_in(t, [session_id])
        before = await maybe_one(t, command_repo.MOVE_START_SQL, [session_id])
        await apply_session_update(t, provider_id, session_id, changes, allow_move=True)
        after = await maybe_one(t, command_repo.MOVE_START_SQL, [session_id])
        change = (
            change_text(before["startsAt"], after["startsAt"], after["timezone"])
            if before is not None and after is not None and clock.ms(before["startsAt"]) != clock.ms(after["startsAt"])
            else None
        )
        return move_preview(booked, (), change)

    return await dry_run(_run)
