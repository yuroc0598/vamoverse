from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.coaches.service.profile import require_provider
from app.domains.events.repo import commands as commands_repo
from app.domains.events.repo.events import (
    CAMP_FIRST_DAY,
    CAMP_KIND,
    CAMP_UPCOMING_DAY,
    COURT_NAME,
    DAYS_DELETE,
    EVENT_SPAN,
    EVENT_SPANS,
    EVENTS_BY_IDS,
    FALLBACK_OPTIONS,
    ONLY_OPTION_IDS,
    OPEN_PEOPLE,
    OPT_DAY_IDS,
    OPTION_DAYS,
    SIGNED_UP_COUNT,
    UPDATE_EVENT,
    event_by_id,
)
from app.domains.events.schemas import EventLevel, EventOption, PerDayPrice
from app.domains.events.service import event_create as create_svc
from app.domains.events.service import held_reprice as reprice_svc
from app.domains.events.service.event_create import CheckedEvent
from app.domains.events.service.event_internals import (
    check_daily,
    check_groups,
    insert_day,
    keep_capacities,
    parse_instant,
    save_options,
    schedule_dates,
    seat_load,
    tell_event_methods_gone,
    top_price,
)
from app.domains.events.service.links import registration_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.payhow import check_methods
from app.domains.progress.service.progress import refuse_match_plan, save_day_plans
from app.domains.progress.types import DayPlan

if TYPE_CHECKING:
    from app.domains.events.schemas import EventChanges, Schedule
    from app.domains.events.types import EventRow, EventRowsById, EventSpan, EventSpansById, OptionRow


async def get_event_row(db: Db, event_id: str, *, for_update: bool | None = None) -> EventRow | None:
    return await maybe_one(db, event_by_id(bool(for_update)), [event_id])


async def require_event_row(db: Db, event_id: str, *, for_update: bool | None = None) -> EventRow:
    row = await get_event_row(db, event_id, for_update=for_update)
    if row is None:
        raise fail.not_found("Event")
    return row


async def missing_fields(db: Db, event_id: str) -> list[tuple[str, str]]:
    event = await require_event_row(db, event_id)
    missing: list[tuple[str, str]] = []
    if not event["title"].strip():
        missing.append(("title", "Add a tournament title." if event["kind"] == "match" else "Add a camp name."))
    days = await maybe_one(db, commands_repo.PUBLISH_DAY_COUNT, [event_id])
    if not days or not days["n"]:
        missing.append(("days", "Pick the first and last day."))
    if event["kind"] == "camp":
        if event["courtId"] is None and not (event["locationName"] or "").strip():
            missing.append(("place", "Pick a place."))
        if event["capacity"] is None:
            missing.append(("spots", "Set the number of spots."))
        options = await maybe_one(db, commands_repo.PUBLISH_OPTION_COUNT, [event_id])
        zero = await maybe_one(db, commands_repo.PUBLISH_ZERO_PRICE, [event_id])
        if event["methods"] and ((not options or not options["n"]) or (zero and zero["n"])):
            missing.append(("price", "Set the price."))
    return missing


async def camp_day_view_path(db: Db, event_id: str, now: datetime) -> str | None:
    kinds = await db.query(CAMP_KIND, [event_id])
    if not kinds or kinds[0]["kind"] != "camp":
        return None
    upcoming = await db.query(CAMP_UPCOMING_DAY, [event_id, now])
    days = upcoming or await db.query(CAMP_FIRST_DAY, [event_id])
    return f"/events/{event_id}/days/{days[0]['id']}" if days else None


def refuse_unfinished_pricing(event: EventRow) -> None:
    return None


async def update_event(db: Db, event: EventRow, changes: EventChanges) -> int:
    provider = await require_provider(db, event["creatorProviderId"])
    refuse_match_plan(event["kind"], changes.day_plan)
    level = _resolved_level(event, changes)
    given = changes.model_fields_set
    if "pricing" in given and "options" in given:
        raise fail.bad_request("Send either price options or a camp price, not both.", {"reason": "pricing_invalid"})
    if "pricing" in given and event["kind"] != "camp":
        raise fail.bad_request("A camp price is for camps.", {"reason": "pricing_invalid"})
    if "bring" in given and event["kind"] != "camp":
        raise fail.bad_request("What to bring is for camps.", {"reason": "bring_invalid"})
    anchor = await create_svc.price_anchor(db, event, changes)
    if "options" in given and event["pricingMode"] != "options":
        raise fail.conflict("This camp is priced as a whole camp. Change its price instead.", {"reason": "pricing_managed"})
    kept = anchor if anchor is not None else (await keep_capacities(db, event["id"], changes.options) if changes.options else None)
    fallback = [_fallback_option(row) for row in await db.query(FALLBACK_OPTIONS, [event["id"]])]
    options = kept if kept is not None else fallback
    per_day = (
        changes.pricing.price_per_day_cents
        if changes.pricing and changes.pricing.mode == "per_day"
        else (event["pricePerDayCents"] if event["pricingMode"] == "per_day" else None)
    )
    next_methods = changes.methods if changes.methods is not None else event["methods"]
    price_for_check = top_price(options) or ((per_day or 0) if next_methods else 0)
    if price_for_check > 0:
        checked_methods = await check_methods(db, event["creatorProviderId"], price_for_check, next_methods)
    else:
        checked_methods = {"methods": list(next_methods), "cardTiming": None}
    following: CheckedEvent = {
        "kind": event["kind"],
        "title": changes.title if changes.title is not None else event["title"],
        "audience": changes.audience if changes.audience is not None else event["audience"],
        "methods": checked_methods["methods"],
        "capacity": changes.capacity if changes.capacity is not None else event["capacity"],
        "ageMin": changes.age_min if "age_min" in given else event["ageMin"],
        "ageMax": changes.age_max if "age_max" in given else event["ageMax"],
        "level": level,
        "courtId": changes.court_id if "court_id" in given else event["courtId"],
        "options": options,
    }
    await create_svc.validate(db, provider, following, is_draft=event["status"] == "draft")
    signed_up = await maybe_one(db, SIGNED_UP_COUNT, [event["id"]])
    if signed_up and signed_up["n"] and bool(following["methods"]) != bool(event["methods"]):
        raise fail.conflict("An event can’t switch between free and paid once people have signed up.", {"reason": "free_locked"})
    before = await seat_load(db, event["id"]) if kept is not None else None
    lowering = "capacity" in given and event["capacity"] is not None and changes.capacity is not None and changes.capacity < event["capacity"]
    if lowering and kept is None:
        assert changes.capacity is not None
        await check_daily(db, event["id"], changes.capacity, None)
    if "location_name" in given:
        place = changes.location_name
    elif event["courtId"]:
        place = None
    else:
        place = event["locationName"]
    await _write_event_row(db, event, changes, following, place)
    if "refund" in given:
        await reprice_svc.sync_event_held_terms(db, event["id"])
    if kept is not None and before is not None:
        await save_options(db, event["id"], kept)
        if "options" in given or "pricing" in given:
            await reprice_svc.sync_event_held(db, event["id"])
        await check_groups(db, event["id"], before)
        if following["capacity"] is not None:
            await check_daily(db, event["id"], following["capacity"], None if lowering else before.busiest)
    if "schedule" in given and changes.schedule is not None:
        if signed_up and signed_up["n"]:
            raise fail.conflict("Days can’t change once people have signed up.", {"reason": "schedule_locked"})
        await replace_schedule(db, event, changes.schedule, None if changes.pricing and changes.pricing.mode == "full" else per_day)
    await save_day_plans(db, event["id"], [DayPlan(**plan.model_dump()) for plan in changes.day_plan or []])
    return await _tell_event_update(db, event, following, place)


async def replace_schedule(db: Db, event: EventRow, schedule: Schedule, per_day_cents: int | None) -> None:
    dates = schedule_dates(schedule)
    pinned = {row["id"]: row["dayIds"] for row in await db.query(OPT_DAY_IDS, [event["id"]])}
    day_dates = {day["id"]: day["date"] for day in await db.query(OPTION_DAYS, [event["id"]])}
    await db.query(DAYS_DELETE, [event["id"]])
    for date in dates:
        await insert_day(db, event["id"], event["timezone"], date, schedule.start_time, schedule.end_time)
    if per_day_cents is not None:
        only = await db.query(ONLY_OPTION_IDS, [event["id"]])
        pricing = PerDayPrice(mode="per_day", price_per_day_cents=per_day_cents)
        await save_options(db, event["id"], [create_svc.priced_option(pricing, only[0]["id"] if only else None, len(dates))])
        return
    rows = await db.query(FALLBACK_OPTIONS, [event["id"]])
    if not rows:
        return
    options = []
    for row in rows:
        ids = pinned.get(row["id"]) or []
        picked = [day_dates[i] for i in ids if i in day_dates]
        options.append(_fallback_option(row).model_copy(update={"dates": None if set(ids) >= set(day_dates) else picked}))
    await save_options(db, event["id"], options)


async def _write_event_row(db: Db, event: EventRow, changes: EventChanges, following: CheckedEvent, place: str | None) -> None:
    given = changes.model_fields_set
    level = following["level"]
    await db.query(
        UPDATE_EVENT,
        [
            event["id"],
            following["title"],
            changes.description if "description" in given else event["description"],
            following["audience"],
            following["courtId"],
            None if following["courtId"] else place,
            changes.location_note if "location_note" in given else event["locationNote"],
            following["methods"],
            following["capacity"],
            following["ageMin"],
            following["ageMax"],
            level.system if level else None,
            level.min if level else None,
            level.max if level else None,
            level.tiers if level else None,
            level.require_linked_rating if level and level.require_linked_rating is not None else False,
            parse_instant(changes.signup_deadline) if "signup_deadline" in given else event["signupDeadline"],
            changes.refund.full_refund_days_before if changes.refund is not None else event["refundFullDaysBefore"],
            changes.refund.late_refund_pct if changes.refund is not None else event["lateRefundPct"],
            changes.listed if "listed" in given else event["listed"],
            changes.pricing.mode if changes.pricing else event["pricingMode"],
            changes.pricing.price_per_day_cents
            if changes.pricing and changes.pricing.mode == "per_day"
            else event["pricePerDayCents"]
            if not changes.pricing
            else None,
            changes.bring if "bring" in given else event["bring"],
        ],
    )


async def _tell_event_update(db: Db, event: EventRow, following: CheckedEvent, place: str | None) -> int:
    next_court = following["courtId"]
    next_place = None if next_court else place
    moved_place = next_court != event["courtId"] or (not next_court and next_place != (None if event["courtId"] else event["locationName"]))
    told = 0
    if moved_place and event["status"] == "published":
        where_row = await maybe_one(db, COURT_NAME, [next_court]) if next_court else None
        where = where_row["name"] if where_row else next_place
        tail = next_court if next_court is not None else next_place
        people = await db.query(OPEN_PEOPLE, [event["id"]])
        for person in people:
            await enqueue(
                db,
                {
                    "userId": person["userId"],
                    "kind": "event.location_changed",
                    "title": f"{event['title']}: new location",
                    "body": f"Now at {where or 'a new place'}.",
                    "link": registration_path(person["id"]),
                    "dedupeKey": f"location:{event['id']}:{person['userId']}:{text.shown(tail)}",
                },
            )
        told += len(people)
    gone = [method for method in event["methods"] if method != "card" and method not in following["methods"]]
    if gone and event["status"] == "published":
        told += await tell_event_methods_gone(db, event, gone, following["methods"])
    return told


def _resolved_level(event: EventRow, changes: EventChanges) -> EventLevel | None:
    if "level" in changes.model_fields_set:
        return changes.level
    if event["levelSystem"] or event["levelTiers"]:
        return EventLevel(
            system=event["levelSystem"],
            min=float(event["levelMin"]) if event["levelMin"] is not None else None,
            max=float(event["levelMax"]) if event["levelMax"] is not None else None,
            tiers=event["levelTiers"],
            require_linked_rating=event["requireLinkedRating"],
        )
    return None


async def event_span(db: Db, event_id: str) -> EventSpan | None:
    return await maybe_one(db, EVENT_SPAN, [event_id])


async def event_rows_by_id(db: Db, ids: list[str]) -> EventRowsById:
    return {r["id"]: r for r in await db.query(EVENTS_BY_IDS, [ids])}


async def event_spans(db: Db, ids: list[str]) -> EventSpansById:
    return {r["event_id"]: r for r in await db.query(EVENT_SPANS, [ids])}


def _as_float(value: object) -> float | None:
    return float(value) if value is not None else None  # type: ignore[arg-type]


def _fallback_option(row: OptionRow) -> EventOption:
    early = row["earlyUntil"]
    division = row["division"]
    level = (division or {}).get("level")
    if level:
        level = {**level, "min": _as_float(level.get("min")), "max": _as_float(level.get("max"))}
    return EventOption.model_validate(
        {
            "id": row["id"],
            "label": row["label"],
            "priceCents": row["priceCents"],
            "earlyPriceCents": row["earlyPriceCents"],
            "earlyUntil": early.isoformat() if early is not None and not isinstance(early, str) else early,
            "dates": row["dates"],
            "capacity": row["capacity"],
            "division": {**division, "level": level} if division else None,
        }
    )
