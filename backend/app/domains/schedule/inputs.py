from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import model_validator

from app.core.schemas import (
    Always,
    Input,
    IsoDate,
    Issue,
    Items,
    Num,
    Opt,
    PersonName,
    ProfileSlug,
    SessionPrice,
    Text,
    WallTime,
    blank_to_none,
    distinct,
    maximum,
    minimum,
    refuse_all,
    sorted_distinct,
    trim,
    whole,
)
from app.shared.wording import AGE_RANGE_MAX, AGE_RANGE_MIN, TIERS

Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]
PayMethod = Literal["card", "venmo", "zelle", "cash"]
OfferingKind = Literal["private", "semi_private", "group", "hitting"]
Audience = Literal["adults", "juniors", "all"]
Visibility = Literal["public", "clients", "invite"]
CardTiming = Literal["at_booking", "after_session", "day_before"]


class ScheduleFields(Input):
    start_date: IsoDate
    start_time: WallTime
    duration_minutes: Annotated[int, Num(whole, minimum(15), maximum(480))]
    slots_per_day: Opt[Annotated[int, Num(whole, minimum(1), maximum(16))]] = 1
    repeat_weekdays: Annotated[list[Annotated[int, Num(whole, minimum(0), maximum(6))]] | None, Items(maximum(7), sorted_distinct, always=True)] = None
    repeat_every_weeks: Opt[Annotated[int, Num(whole, minimum(1), maximum(4))]] = 1
    end_date: Annotated[IsoDate | None, Always()] = None


class DetailFields(Input):
    title: Annotated[str, Text(trim, minimum(1), maximum(120))]
    description: Annotated[str | None, Text(trim, maximum(2000), blank_to_none)] = None
    discipline: Annotated[Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"] | None, Always()] = None
    audience: Opt[Audience] = "adults"
    age_min: Annotated[int | None, Num(whole, minimum(AGE_RANGE_MIN), maximum(AGE_RANGE_MAX)), Always()] = None
    age_max: Annotated[int | None, Num(whole, minimum(AGE_RANGE_MIN), maximum(AGE_RANGE_MAX)), Always()] = None
    capacity: Annotated[int, Num(whole, minimum(1), maximum(40))]
    price_cents: SessionPrice
    methods: Annotated[list[PayMethod], Items(maximum(4))] = []  # noqa: RUF012
    card_timing: Annotated[CardTiming | None, Always()] = None
    accepts_credits: Opt[bool] = False
    level_system: Annotated[Literal["utr", "ntrp", "wtn"] | None, Always()] = None
    level_min: Annotated[float | None, Num(), Always()] = None
    level_max: Annotated[float | None, Num(), Always()] = None
    level_tiers: Annotated[list[Tier] | None, Items(maximum(len(TIERS)), distinct, always=True)] = None
    visibility: Opt[Visibility] = "public"
    court_id: Annotated[str | None, Always()] = None
    location_name: Annotated[str | None, Text(trim, maximum(120), blank_to_none)] = None
    location_note: Annotated[str | None, Text(trim, maximum(500), blank_to_none)] = None


class OfferingKindField(Input):
    kind: OfferingKind


class OfferingInput(ScheduleFields, DetailFields, OfferingKindField):
    pass


class OfferingUpdateInput(Input):
    offering_id: str
    title: Opt[Annotated[str, Text(trim, minimum(1), maximum(120))]] = None
    description: Annotated[str | None, Text(trim, maximum(2000), blank_to_none, always=False)] = None
    discipline: Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"] | None = None
    audience: Opt[Audience] = None
    age_min: Annotated[int | None, Num(whole, minimum(AGE_RANGE_MIN), maximum(AGE_RANGE_MAX))] = None
    age_max: Annotated[int | None, Num(whole, minimum(AGE_RANGE_MIN), maximum(AGE_RANGE_MAX))] = None
    capacity: Opt[Annotated[int, Num(whole, minimum(1), maximum(40))]] = None
    price_cents: Opt[SessionPrice] = None
    methods: Opt[Annotated[list[PayMethod], Items(maximum(4))]] = None
    card_timing: CardTiming | None = None
    accepts_credits: Opt[bool] = None
    level_system: Literal["utr", "ntrp", "wtn"] | None = None
    level_min: Annotated[float | None, Num()] = None
    level_max: Annotated[float | None, Num()] = None
    level_tiers: Annotated[list[Tier] | None, Items(maximum(len(TIERS)), distinct)] = None
    visibility: Opt[Visibility] = None
    court_id: str | None = None
    location_name: Annotated[str | None, Text(trim, maximum(120), blank_to_none, always=False)] = None
    location_note: Annotated[str | None, Text(trim, maximum(500), blank_to_none, always=False)] = None
    start_date: Opt[IsoDate] = None
    start_time: Opt[WallTime] = None
    duration_minutes: Opt[Annotated[int, Num(whole, minimum(15), maximum(480))]] = None
    slots_per_day: Opt[Annotated[int, Num(whole, minimum(1), maximum(16))]] = None
    repeat_weekdays: Annotated[list[Annotated[int, Num(whole, minimum(0), maximum(6))]] | None, Items(maximum(7), sorted_distinct)] = None
    repeat_every_weeks: Opt[Annotated[int, Num(whole, minimum(1), maximum(4))]] = None
    end_date: IsoDate | None = None


class SessionUpdateInput(Input):
    session_id: str
    date: Opt[IsoDate] = None
    start_time: Opt[WallTime] = None
    duration_minutes: Opt[Annotated[int, Num(whole, minimum(15), maximum(480))]] = None
    capacity: Opt[Annotated[int, Num(whole, minimum(1), maximum(40))]] = None
    price_cents: Opt[SessionPrice] = None
    note: Annotated[str | None, Text(trim, maximum(500), blank_to_none, always=False)] = None
    court_status: Opt[Literal["unknown", "walk_up", "booked", "needs_booking"]] = None
    court_confirmation: Annotated[str | None, Text(trim, maximum(120), blank_to_none, always=False)] = None
    court_id: Opt[str] = None
    repeat: Opt[Literal["once", "every_week"]] = None
    allow_overlap: Opt[bool] = False
    remove_empty: Opt[bool] = False


class SessionMoveInput(SessionUpdateInput):
    pass


class OfferingMoveInput(OfferingUpdateInput):
    allow_overlap: Opt[bool] = False
    remove_empty: Opt[bool] = False
    skip_event_days: Opt[bool] = False
    holidays: Literal["skip", "keep"] | None = None
    from_session_id: Opt[str] = None


def refuse_non_dict(data: Any) -> Any:
    if isinstance(data, dict):
        return data
    raise refuse_all([Issue(), Issue()])


class OfferingCreateInput(OfferingInput):
    @model_validator(mode="before")
    @classmethod
    def _pair(cls, data: Any) -> Any:
        return refuse_non_dict(data)

    for_player_id: str | None = None
    player_id: str | None = None
    for_phone: Annotated[str | None, Text(trim, maximum(32))] = None
    for_name: PersonName | None = None
    allow_overlap: Opt[bool] = False
    remove_empty: Opt[bool] = False
    skip_event_days: Opt[bool] = False
    holidays: Literal["skip", "keep"] | None = None


class DayDate(Input):
    date: IsoDate


class DayCancelInput(Input):
    date: IsoDate
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None
    version: Annotated[str | None, Text(trim, blank_to_none)] = None


class OfferingId(Input):
    offering_id: str


class SessionId(Input):
    session_id: str


class AddDateInput(Input):
    offering_id: str
    date: IsoDate
    allow_overlap: Opt[bool] = False
    remove_empty: Opt[bool] = False


class ArchiveInput(Input):
    offering_id: str
    cancel_booked: Opt[bool] = False


class OfferedScope(Input):
    scope: Opt[Literal["upcoming", "past"]] = "upcoming"


class ProviderSlug(Input):
    slug: ProfileSlug


class SeriesViewInput(Input):
    offering_id: str


__all__ = [
    "AddDateInput",
    "ArchiveInput",
    "DayCancelInput",
    "DayDate",
    "DetailFields",
    "OfferedScope",
    "OfferingCreateInput",
    "OfferingId",
    "OfferingInput",
    "OfferingMoveInput",
    "OfferingUpdateInput",
    "ProviderSlug",
    "ScheduleFields",
    "SeriesViewInput",
    "SessionId",
    "SessionMoveInput",
    "SessionUpdateInput",
]
