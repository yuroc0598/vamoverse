from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.coaches.service.courts import get_court
from app.domains.coaches.service.profile import require_provider
from app.domains.events.repo.events import (
    EVENT_INSERT,
    HOST_CREATOR_INSERT,
    ONLY_GROUP_WITHOUT_PRICE,
    ONLY_OPTION_IDS,
    SCHEDULED_DAY_COUNT,
    WAIVER_INSERT,
)
from app.domains.events.schemas import EventOption
from app.domains.events.service.event_internals import insert_day, parse_instant, save_options, schedule_dates, top_price
from app.domains.events.types import Blocker
from app.domains.payments.service.payhow import check_methods
from app.domains.progress.service.progress import refuse_match_plan, save_day_plans
from app.domains.progress.types import DayPlan

if TYPE_CHECKING:
    from app.domains.coaches.types import ProviderSettings
    from app.domains.events.schemas import Audience, EventChanges, EventLevel, FullPrice, NewEvent, PerDayPrice
    from app.domains.events.types import EventRow
    from app.shared.types import PayMethod


class CheckedEvent(TypedDict):
    kind: str
    title: str
    audience: Audience
    methods: list[PayMethod]
    capacity: int | None
    ageMin: float | None
    ageMax: float | None
    level: EventLevel | None
    courtId: str | None
    options: list[EventOption]


MAX_DIVISION_CAPACITY = 128


def create_blocker(provider: ProviderSettings | None) -> Blocker | None:
    if provider is None:
        return Blocker(reason="not_provider", message="Set up your coaching profile first.")
    if not provider["offersCoaching"]:
        return Blocker(reason="not_coach", message="Only coaches can create camps and tournaments. Turn on coaching in Settings.")
    return None


def audience_blocker(provider: ProviderSettings, audience: Audience) -> Blocker | None:
    if audience != "adults" and provider["safetyStatus"] != "verified":
        return Blocker(reason="safety_required", message="Events for juniors need your safety check first (Settings → Coaching & paid hitting).")
    return None


_LEVEL_RANGES: dict[str, tuple[float, float]] = {"utr": (1, 16.5), "ntrp": (1, 7), "wtn": (1, 40)}


def check_level(level: EventLevel | None) -> None:
    if level is None:
        return
    if not level.system and (level.min is not None or level.max is not None):
        raise fail.bad_request("Choose a rating system for the level range.", {"reason": "level_invalid"})
    if level.system:
        low, high = _LEVEL_RANGES[level.system]
        for value in (level.min, level.max):
            if value is not None and (value < low or value > high):
                raise fail.bad_request(f"{level.system.upper()} levels run {low:g}–{high:g}.", {"reason": "level_invalid"})
        if level.min is not None and level.max is not None and level.min > level.max:
            raise fail.bad_request("Minimum level is above the maximum.", {"reason": "level_invalid"})
    if not level.system and not level.tiers and level.require_linked_rating:
        raise fail.bad_request("A linked-rating rule needs a UTR range.", {"reason": "level_invalid"})


async def validate(db: Db, provider: ProviderSettings, event: CheckedEvent, *, is_draft: bool) -> None:
    blocked = create_blocker(provider)
    if blocked:
        raise fail.forbidden(blocked.message, {"reason": blocked.reason})
    audience = audience_blocker(provider, event["audience"])
    if audience:
        raise fail.forbidden(audience.message, {"reason": audience.reason})
    if event["courtId"] is not None and not await get_court(db, provider["id"], event["courtId"]):
        raise fail.not_found("Court")
    if event["ageMin"] is not None and event["ageMax"] is not None and event["ageMin"] > event["ageMax"]:
        raise fail.bad_request("The minimum age is above the maximum.", {"reason": "age_invalid"})
    check_level(event["level"])
    for option in event["options"]:
        if not event["methods"] and (option.price_cents != 0 or option.early_price_cents):
            raise fail.bad_request("Free events have no price.", {"reason": "price_invalid"})
        if event["methods"] and option.price_cents < 100 and (option.price_cents != 0 or not is_draft):
            raise fail.bad_request("Set a price of at least $1, or make it free.", {"reason": "price_invalid"})
        if (option.early_price_cents is None) != (option.early_until is None):
            raise fail.bad_request("An early-bird price needs an end date (and the other way round).", {"reason": "option_invalid"})
        if option.early_price_cents is not None and (option.early_price_cents >= option.price_cents or option.early_price_cents < 100):
            raise fail.bad_request("The early-bird price must be at least $1 and below the regular price.", {"reason": "option_invalid"})
        if option.capacity is not None and event["capacity"] is not None and option.capacity > event["capacity"]:
            raise fail.bad_request(
                "A division can’t hold more players than the whole tournament."
                if event["kind"] == "match"
                else "A group can’t hold more people than the whole camp.",
                {"reason": "option_invalid"},
            )
        if event["kind"] == "camp" and option.division:
            raise fail.bad_request("Divisions are for matches.", {"reason": "option_invalid"})
        if event["kind"] == "match":
            division = option.division
            if not division:
                raise fail.bad_request("Each division needs singles or doubles and who it’s for.", {"reason": "division_invalid"})
            if option.capacity is None or option.capacity > MAX_DIVISION_CAPACITY:
                raise fail.bad_request(f"Give each division a player limit of {MAX_DIVISION_CAPACITY} or fewer.", {"reason": "division_invalid"})
            if division.format == "doubles" and option.capacity % 2:
                raise fail.bad_request("A doubles division needs an even player limit.", {"reason": "division_invalid"})
            if division.age_min is not None and division.age_max is not None and division.age_min > division.age_max:
                raise fail.bad_request("The division’s minimum age is above its maximum.", {"reason": "age_invalid"})
            check_level(division.level)
            if division.gender in ("boys", "girls") and event["audience"] == "adults":
                raise fail.bad_request("Boys’ and girls’ divisions need a juniors (or all-ages) event.", {"reason": "division_invalid"})
            if division.gender in ("men", "women") and event["audience"] == "juniors":
                raise fail.bad_request("Men’s and women’s divisions need an adults (or all-ages) event.", {"reason": "division_invalid"})


def priced_option(pricing: FullPrice | PerDayPrice, option_id: str | None = None, day_count: int | None = None) -> EventOption:
    if pricing.mode == "full":
        option = EventOption(label="Whole camp", price_cents=pricing.price_cents)
    else:
        option = EventOption(label="Whole camp", price_cents=pricing.price_per_day_cents * max(1, day_count or 0))
    return option.model_copy(update={"id": option_id}) if option_id else option


def normalize_event_input(raw: NewEvent) -> NewEvent:
    if raw.options and raw.pricing:
        raise fail.bad_request("Send either price options or a camp price, not both.", {"reason": "pricing_invalid"})
    if raw.pricing and raw.kind != "camp":
        raise fail.bad_request("A camp price is for camps.", {"reason": "pricing_invalid"})
    if raw.bring and raw.kind != "camp":
        raise fail.bad_request("What to bring is for camps.", {"reason": "bring_invalid"})
    if raw.pricing and raw.pricing.mode == "per_day" and raw.kind == "camp":
        if raw.schedule is None:
            return raw.model_copy(update={"options": raw.options or []})
        days = len(schedule_dates(raw.schedule))
        return raw.model_copy(update={"options": raw.options or [priced_option(raw.pricing, None, days)]})
    return raw.model_copy(update={"options": raw.options or ([priced_option(raw.pricing)] if raw.pricing else [])})


async def create_event(db: Db, provider_id: str, user_id: str, given: NewEvent) -> str:
    raw = normalize_event_input(given)
    provider = await require_provider(db, provider_id)
    pending = raw.pricing.price_per_day_cents if raw.pricing and raw.pricing.mode == "per_day" else 0
    price_for_check = top_price(raw.options or []) or (pending if raw.methods else 0)
    methods = (await check_methods(db, provider_id, price_for_check, raw.methods))["methods"] if price_for_check > 0 else list(raw.methods)
    refuse_match_plan(raw.kind, raw.day_plan)
    await validate(
        db,
        provider,
        {
            "kind": raw.kind,
            "title": raw.title,
            "audience": raw.audience,
            "methods": methods,
            "capacity": raw.capacity,
            "ageMin": raw.age_min,
            "ageMax": raw.age_max,
            "level": raw.level,
            "courtId": raw.court_id,
            "options": raw.options or [],
        },
        is_draft=True,
    )
    dates = schedule_dates(raw.schedule) if raw.schedule else []
    event_id = new_id("evt")
    level = raw.level
    refund = raw.refund
    await db.query(
        EVENT_INSERT,
        [
            event_id,
            provider_id,
            raw.kind,
            raw.title,
            raw.description,
            raw.audience,
            provider["timezone"],
            raw.court_id,
            None if raw.court_id else raw.location_name,
            raw.location_note,
            methods,
            raw.capacity,
            raw.age_min,
            raw.age_max,
            level.system if level else None,
            level.min if level else None,
            level.max if level else None,
            level.tiers if level else None,
            level.require_linked_rating if level and level.require_linked_rating is not None else False,
            parse_instant(raw.signup_deadline),
            refund.full_refund_days_before if refund else 7,
            refund.late_refund_pct if refund else 50,
            raw.listed,
            (raw.pricing.mode if raw.pricing else None) or "options",
            raw.pricing.price_per_day_cents if raw.pricing and raw.pricing.mode == "per_day" else None,
            raw.bring,
        ],
    )
    for date in dates:
        assert raw.schedule is not None
        await insert_day(db, event_id, provider["timezone"], date, raw.schedule.start_time, raw.schedule.end_time)
    await save_options(db, event_id, raw.options or [])
    await save_day_plans(db, event_id, [DayPlan(**plan.model_dump()) for plan in raw.day_plan or []])
    await db.query(HOST_CREATOR_INSERT, [new_id("eho"), event_id, user_id])
    if raw.waiver_body:
        await db.query(WAIVER_INSERT, [new_id("ewv"), event_id, raw.waiver_body, user_id])
    return event_id


async def price_anchor(db: Db, event: EventRow, changes: EventChanges) -> list[EventOption] | None:
    if not changes.pricing:
        return None
    only = await db.query(ONLY_OPTION_IDS, [event["id"]])
    unpriced = event["status"] == "draft" and await maybe_one(db, ONLY_GROUP_WITHOUT_PRICE, [event["id"]])
    if event["pricingMode"] == "options" and only and not unpriced:
        raise fail.conflict("This camp uses its existing price options. Change them there.", {"reason": "pricing_unsupported"})
    if changes.pricing.mode == "per_day":
        scheduled = await maybe_one(db, SCHEDULED_DAY_COUNT, [event["id"]])
        days = scheduled["n"] if scheduled else 0
        return [priced_option(changes.pricing, only[0]["id"] if only else None, days)]
    return [priced_option(changes.pricing, only[0]["id"] if only else None)]
