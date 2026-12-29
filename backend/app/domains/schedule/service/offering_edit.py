from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one, tx, update_row
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.bookings.service.place_moved import record_new_place, views_of
from app.domains.bookings.service.placing import place_booking
from app.domains.bookings.service.records import lock_session
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.bookings.types import SeatAsk
from app.domains.coaches.service.profile import require_provider
from app.domains.payments.service.payhow import check_methods
from app.domains.schedule.repo import offering_edit as repo
from app.domains.schedule.repo.offerings import ADVISORY_LOCK
from app.domains.schedule.service.offering_move import (
    merge_save_notices,
    post_group_court_changed_for_offering,
    tell_methods_gone,
    tell_place,
)
from app.domains.schedule.service.offering_reshape import _adopt_fresh, _booked_by, _end_only, _move_booked, _rebuild_invite
from app.domains.schedule.service.offerings import (
    days_taken_out,
    event_overlaps,
    generate_sessions,
    get_offering,
    require_own_offering,
    students_of,
    to_spec,
    validate,
)
from app.domains.schedule.service.overlap import check_overlaps
from app.domains.schedule.service.recurrence import GENERATION_HORIZON_DAYS, check_ends_by_midnight
from app.domains.schedule.service.series_notice import names_of
from app.domains.schedule.types import AdoptFresh, EndOnly, FinishUpdate, MoveBooked, Offering, RebuildInvite
from app.shared import time as ttime
from app.shared.age_range import audience_for_age_range
from app.shared.wording import MOVE_COPY, SERIES_GAP_COPY, SERIES_STATUS_COPY

if TYPE_CHECKING:
    from app.domains.schedule.schemas import UpdateOffering
    from app.domains.schedule.types import (
        AddedDate,
        OfferingUpdate,
        OverlapChoice,
        SessionView,
    )
    from app.domains.settlement.types import Effects

SCHEDULE_KEYS = ("startDate", "startTime", "durationMinutes", "slotsPerDay", "repeatWeekdays", "repeatEveryWeeks", "endDate")


async def update_offering(
    db: Db,
    provider_id: str,
    offering_id: str,
    changes: UpdateOffering,
    choice: OverlapChoice | None = None,
    *,
    allow_move: bool | None = None,
    from_start: datetime | None = None,
) -> OfferingUpdate:
    async with tx() as t:
        return await apply_offering_update(t, provider_id, offering_id, changes, choice, allow_move=allow_move, from_start=from_start)


CHOICE_KEYS = ("allowOverlap", "removeEmpty", "skipEventDays", "holidays", "fromSessionId")


async def _prepare_offering_update(
    t: Db, provider_id: str, offering_id: str, changes: UpdateOffering, allow_move: bool | None, from_start: datetime | None
) -> tuple[Offering, Offering, bool, bool, bool]:
    current = await require_own_offering(t, provider_id, offering_id)
    provider = await require_provider(t, provider_id)
    sent = {k: v for k, v in changes.given().items() if k not in CHOICE_KEYS}
    merged = {**current, **sent}
    checked = await check_methods(
        t, provider_id, merged["priceCents"], merged["methods"], sent.get("cardTiming") if sent.get("cardTiming") is not None else merged["cardTiming"]
    )
    new = Offering(**{**merged, **checked})
    new["audience"] = audience_for_age_range(new["ageMin"], new["ageMax"], new["audience"])
    await validate(t, provider, new)
    if new["capacity"] < current["capacity"]:
        worst = await maybe_one(t, repo.worst_capacity_sql(OPEN_SQL), [offering_id, clock.business_now()])
        if worst and worst["n"] > new["capacity"]:
            date = ttime.format_date_time(worst["startsAt"], current["timezone"], {"hour": None, "minute": None}).replace(",", "", 1)
            raise fail.conflict(
                SERIES_STATUS_COPY["capacityFloor"].replace("{n}", str(worst["n"]), 1).replace("{date}", date, 1).replace("{n}", str(worst["n"]), 1),
                {"reason": "capacity_below_booked"},
            )
    schedule_changed = any(codec.text(new[k]) != codec.text(current[k]) for k in SCHEDULE_KEYS)
    time_only = schedule_changed and all(k in ("startTime", "durationMinutes") or codec.text(new[k]) == codec.text(current[k]) for k in SCHEDULE_KEYS)
    move_booked = current["visibility"] == "invite" and time_only
    end_only = schedule_changed and all(k == "endDate" or codec.text(new[k]) == codec.text(current[k]) for k in SCHEDULE_KEYS)
    if schedule_changed and not end_only:
        check_ends_by_midnight(to_spec(new))
    if (
        schedule_changed
        and not end_only
        and not allow_move
        and await maybe_one(
            t,
            repo.move_needed_sql(OPEN_SQL, from_start is not None),
            [offering_id, clock.business_now(), from_start] if from_start is not None else [offering_id, clock.business_now()],
        )
    ):
        raise fail.conflict(MOVE_COPY["needPreview"], {"reason": "move_needed", "preview": "offering", "id": offering_id})
    return current, new, schedule_changed, move_booked, end_only


async def _detach_and_regrow(t: Db, provider_id: str, offering_id: str, current: Offering, ch: OverlapChoice, skip_days: set[str]) -> int:
    kept = await t.query(repo.detach_kept_sql(OPEN_SQL), [offering_id, clock.business_now()])
    await t.query(repo.PRUNE_DETACHED_SQL, [offering_id, clock.business_now()])
    today = ttime.today_in(current["timezone"], clock.business_now())
    regenerated = await get_offering(t, offering_id)
    assert regenerated is not None
    await generate_sessions(t, regenerated, today, ttime.add_days(today, GENERATION_HORIZON_DAYS), skip_days)
    fresh = await t.query(repo.FRESH_SQL, [offering_id, clock.business_now()])
    overlap_choice: OverlapChoice = {**ch, "ignoreKeptOf": offering_id, "events": True}
    await check_overlaps(t, provider_id, [r["id"] for r in fresh], overlap_choice)
    return len(kept)


async def _days_left_out(t: Db, current: Offering, new: Offering) -> set[str]:
    left_out = await days_taken_out(t, current)
    if not new["repeatWeekdays"] and (current["repeatWeekdays"] or new["startDate"] != current["startDate"]):
        left_out.discard(new["startDate"])
        await t.query(repo.DELETE_SKIP_SQL, [current["id"], new["startDate"]])
    return left_out


async def _booked_before(t: Db, offering_id: str, schedule_changed: bool) -> list[SessionView]:
    if schedule_changed:
        return []
    return await views_of(t, [r["id"] for r in await t.query(repo.booked_ids_sql(OPEN_SQL), [offering_id, clock.business_now()])])


async def _touch_future(t: Db, offering_id: str, new: Offering, from_start: datetime | None) -> list[str]:
    await t.query(
        repo.lock_future_sql(from_start is not None),
        [offering_id, clock.business_now(), from_start] if from_start is not None else [offering_id, clock.business_now()],
    )
    await t.query(
        repo.touch_future_sql(from_start is not None),
        [offering_id, new["capacity"], new["priceCents"], clock.business_now(), from_start]
        if from_start is not None
        else [offering_id, new["capacity"], new["priceCents"], clock.business_now()],
    )
    pages: list[str] = []
    if new["priceCents"] == 0:
        for invite in await t.query(repo.FREE_INVITES_SQL, [offering_id, clock.business_now()]):
            pages.extend(await cancel_pending_checkouts(t, invite["id"]))
    return pages


async def _finish_update(flow: FinishUpdate) -> OfferingUpdate:
    if flow.new["courtId"] and flow.new["courtId"] != flow.current["courtId"]:
        await post_group_court_changed_for_offering(flow.t, flow.provider_id, flow.offering_id, flow.new)
    place_changed = any(codec.text(flow.new[key]) != codec.text(flow.current[key]) for key in ("courtId", "locationName", "locationNote"))
    if place_changed:
        current_place = flow.current["locationName"] if flow.current["locationName"] is not None else None
        next_place = flow.new["locationName"] if flow.new["locationName"] is not None else None
        new_place = flow.new["courtId"] != flow.current["courtId"] or next_place != current_place
        for uid in await tell_place(flow.t, flow.offering_id, flow.new, new_place):
            flow.told.setdefault(uid, False)
        await record_new_place(flow.t, flow.provider_id, flow.before)
    gone_methods = [m for m in flow.current["methods"] if m != "card" and m not in flow.new["methods"]]
    if gone_methods:
        for uid in await tell_methods_gone(flow.t, flow.offering_id, gone_methods, flow.new):
            flow.told.setdefault(uid, False)
    await merge_save_notices(flow.t, flow.offering_id, flow.since)
    offering = await get_offering(flow.t, flow.offering_id)
    assert offering is not None
    return {
        "offering": offering,
        "keptWithBookings": flow.kept_with_bookings,
        "notice": " ".join(flow.notices) if flow.notices else None,
        "eventOverlaps": await event_overlaps(flow.t, flow.provider_id, flow.offering_id),
        "effects": flow.effects,
        "told": await names_of(flow.t, flow.told),
        "timeChanged": any(flow.told.values()),
        "placeChanged": place_changed,
    }


async def apply_offering_update(
    t: Db,
    provider_id: str,
    offering_id: str,
    changes: UpdateOffering,
    choice: OverlapChoice | None = None,
    *,
    allow_move: bool | None = None,
    from_start: datetime | None = None,
) -> OfferingUpdate:
    ch: OverlapChoice = choice if choice is not None else {}
    current, new, schedule_changed, move_booked, end_only = await _prepare_offering_update(t, provider_id, offering_id, changes, allow_move, from_start)
    effects: Effects = {"refunds": [], "charges": []}

    def _collect(e: Effects) -> None:
        effects["refunds"].extend(e["refunds"])
        effects["charges"].extend(e["charges"])

    await t.query(ADVISORY_LOCK, [provider_id])
    since = (await t.query(repo.CLOCK_SQL, []))[0]["since"]
    skip_days, before = await _days_left_out(t, current, new), await _booked_before(t, offering_id, schedule_changed)
    await update_row(
        t,
        "offerings",
        offering_id,
        {
            "title": new["title"],
            "description": new["description"],
            "discipline": new["discipline"],
            "audience": new["audience"],
            "age_min": new["ageMin"],
            "age_max": new["ageMax"],
            "capacity": new["capacity"],
            "price_cents": new["priceCents"],
            "pay_methods": new["methods"],
            "card_timing": new["cardTiming"],
            "accepts_credits": new["acceptsCredits"],
            "level_system": new["levelSystem"],
            "level_min": new["levelMin"],
            "level_max": new["levelMax"],
            "level_tiers": new["levelTiers"],
            "visibility": new["visibility"],
            "court_id": new["courtId"],
            "location_name": new["locationName"],
            "location_note": new["locationNote"],
            "start_date": new["startDate"],
            "start_time": new["startTime"],
            "duration_minutes": new["durationMinutes"],
            "slots_per_day": new["slotsPerDay"],
            "repeat_weekdays": new["repeatWeekdays"],
            "repeat_every_weeks": new["repeatEveryWeeks"],
            "end_date": new["endDate"],
        },
    )
    effects["checkouts"] = await _touch_future(t, offering_id, new, from_start)
    kept_with_bookings = 0
    notices: list[str] = []
    told: dict[str, bool] = {}
    if move_booked:
        await _move_booked(MoveBooked(t, provider_id, offering_id, current, new, ch, notices, told, effects, from_start))
    elif end_only and new["slotsPerDay"] == 1:
        await _end_only(EndOnly(t, provider_id, offering_id, current, new, ch, told, skip_days, _collect))
    elif schedule_changed and current["visibility"] == "invite" and (current["slotsPerDay"] != 1 or new["slotsPerDay"] != 1):
        await _rebuild_invite(RebuildInvite(t, provider_id, offering_id, current, new, ch, told, skip_days, _collect))
    elif schedule_changed and current["slotsPerDay"] == 1 and new["slotsPerDay"] == 1:
        await _adopt_fresh(AdoptFresh(t, provider_id, offering_id, current, new, ch, skip_days, notices, told, _collect))
    elif schedule_changed:
        kept_with_bookings = await _detach_and_regrow(t, provider_id, offering_id, current, ch, skip_days)
    return await _finish_update(FinishUpdate(t, provider_id, offering_id, current, new, before, since, kept_with_bookings, notices, told, effects))


async def add_date_back(db: Db, provider_id: str, offering_id: str, date: str, choice: OverlapChoice | None = None) -> AddedDate:
    ch: OverlapChoice = choice if choice is not None else {}
    offering = await require_own_offering(db, provider_id, offering_id)
    if offering["status"] != "active":
        raise fail.conflict(SERIES_GAP_COPY["stopped"], {"reason": "series_stopped"})
    starts_at = ttime.zoned_to_utc(date, offering["startTime"][:5], offering["timezone"])
    if clock.ms(starts_at) <= clock.ms(clock.business_now()):
        raise fail.bad_request("Pick a time in the future.", {"reason": "start_passed"})

    async with tx() as t:
        await t.query(ADVISORY_LOCK, [provider_id])
        if await maybe_one(t, repo.ADD_DATE_TAKEN_SQL, [offering_id, offering["timezone"], date]):
            raise fail.conflict(SERIES_GAP_COPY["already"], {"reason": "series_time_taken"})
        id = new_id("ses")
        await t.query(
            repo.INSERT_ONE_SESSION_SQL,
            [
                id,
                offering_id,
                provider_id,
                starts_at,
                starts_at + timedelta(milliseconds=offering["durationMinutes"] * 60_000),
                offering["capacity"],
                offering["priceCents"],
            ],
        )
        await t.query(repo.DELETE_SKIP_SQL, [offering_id, date])
        day_choice: OverlapChoice = {**ch, "events": True, "skipEventDays": False}
        await check_overlaps(t, provider_id, [id], day_choice)
        told: list[str] = []
        if offering["visibility"] == "invite":
            for s in await students_of(t, offering_id):
                player = await get_player(t, s["playerId"])
                assert player is not None
                await place_booking(
                    t,
                    ask=SeatAsk(session=await lock_session(t, id), player=player, booked_by_user_id=_booked_by(player), by_provider=True),
                    use_credit=True,
                )
                by = player["userId"] if player["userId"] is not None else player["guardianUserId"]
                assert by is not None
                told.append(by)
        return {"sessionId": id, "told": told}
