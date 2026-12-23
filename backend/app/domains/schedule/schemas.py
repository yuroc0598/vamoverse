from typing import Annotated, Literal

from pydantic import BeforeValidator, ConfigDict, Field, StringConstraints

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, ClockTime, Day, LeftOut, Refusal, SessionPrice, says, text_up_to
from app.shared.wording import AGE_RANGE_MAX, AGE_RANGE_MIN, ERROR_REASONS

SessionScope = Literal["upcoming", "past"]
Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]
PayMethod = Literal["card", "venmo", "zelle", "cash"]
Kind = Literal["private", "semi_private", "group", "hitting"]
Audience = Literal["adults", "juniors", "all"]
Visibility = Literal["public", "clients", "invite"]
CardTiming = Literal["at_booking", "after_session"]
SkipKeep = Literal["skip", "keep"]
OnceEvery = Literal["once", "every_week"]
CourtStatus = Literal["unknown", "walk_up", "booked", "needs_booking"]
Discipline = Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"]

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
LongText = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=2000), BLANK_IS_NONE]
PlaceText = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=120), BLANK_IS_NONE]
NoteText = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=500), BLANK_IS_NONE]
DayText = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=300), BLANK_IS_NONE]
Capped = Annotated[int, Field(ge=1, le=40)]
Long = Annotated[int, Field(ge=15, le=480)]
Slots = Annotated[int, Field(ge=1, le=16)]
Weekday = Annotated[int, Field(ge=0, le=6)]
EveryWeeks = Annotated[int, Field(ge=1, le=4)]
Age = Annotated[int | None, Field(ge=AGE_RANGE_MIN, le=AGE_RANGE_MAX)]
Methods = Annotated[list[PayMethod], Field(max_length=4)]
ForName = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=80), says(lambda name: len(name) >= 1, "Required")]


def _take_at_most(items: list | None, longest: int) -> list | None:
    if items is not None and len(items) > longest:
        raise Refusal(ERROR_REASONS["invalid_input"])
    return items


def _weekdays(value: list[int] | None) -> list[int] | None:
    if not isinstance(value, list):
        return value
    days = _take_at_most(value, 7)
    return sorted(set(days)) if days else None


def _tiers(value: list[str] | None) -> list[str] | None:
    if not isinstance(value, list):
        return value
    kept = _take_at_most(value, 8)
    return list(dict.fromkeys(kept)) if kept else None


Weekdays = Annotated[list[Weekday] | None, BeforeValidator(_weekdays)]
Tiers = Annotated[list[Tier] | None, BeforeValidator(_tiers)]


class UpdateOffering(Body):
    title: LeftOut[Title] = None
    description: LongText = None
    discipline: Discipline | None = None
    audience: LeftOut[Audience] = None
    age_min: Age = None
    age_max: Age = None
    capacity: LeftOut[Capped] = None
    price_cents: LeftOut[SessionPrice] = None
    methods: LeftOut[Methods] = None
    card_timing: CardTiming | None = None
    accepts_credits: LeftOut[bool] = None
    level_system: Literal["utr", "ntrp", "wtn"] | None = None
    level_min: float | None = None
    level_max: float | None = None
    level_tiers: Tiers = None
    visibility: LeftOut[Visibility] = None
    court_id: str | None = None
    location_name: PlaceText = None
    location_note: NoteText = None
    start_date: LeftOut[Day] = None
    start_time: LeftOut[ClockTime] = None
    duration_minutes: LeftOut[Long] = None
    slots_per_day: LeftOut[Slots] = None
    repeat_weekdays: Weekdays = None
    repeat_every_weeks: LeftOut[EveryWeeks] = None
    end_date: Day | None = None
    allow_overlap: bool = False
    remove_empty: bool = False
    skip_event_days: bool = False
    holidays: SkipKeep | None = None


class MoveOffering(UpdateOffering):
    from_session_id: LeftOut[str] = None


class NewOffering(Body):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "kind": "group",
                    "title": "Saturday Clinic",
                    "capacity": 8,
                    "priceCents": 4000,
                    "methods": ["card"],
                    "startDate": "2026-12-30",
                    "startTime": "10:00",
                    "durationMinutes": 60,
                    "allowOverlap": True,
                    "holidays": "keep",
                }
            ]
        }
    )
    kind: Kind
    title: Title
    description: LongText = None
    discipline: Discipline | None = None
    audience: Audience = "adults"
    age_min: Age = None
    age_max: Age = None
    capacity: Capped
    price_cents: SessionPrice
    methods: Methods = Field(default_factory=list)
    card_timing: CardTiming | None = None
    accepts_credits: bool = False
    level_system: Literal["utr", "ntrp", "wtn"] | None = None
    level_min: float | None = None
    level_max: float | None = None
    level_tiers: Tiers = None
    visibility: Visibility = "public"
    court_id: str | None = None
    location_name: PlaceText = None
    location_note: NoteText = None
    start_date: Day
    start_time: ClockTime
    duration_minutes: Long
    slots_per_day: Slots = 1
    repeat_weekdays: Weekdays = None
    repeat_every_weeks: EveryWeeks = 1
    end_date: Day | None = None
    for_player_id: Annotated[str | None, Field(description="The player this series is for.")] = None
    for_phone: Annotated[str | None, text_up_to(32)] = None
    for_name: ForName = None
    allow_overlap: bool = False
    remove_empty: bool = False
    skip_event_days: bool = False
    holidays: SkipKeep | None = None


class UpdateSession(Body):
    date: LeftOut[Day] = None
    start_time: LeftOut[ClockTime] = None
    duration_minutes: LeftOut[Long] = None
    capacity: LeftOut[Capped] = None
    price_cents: LeftOut[SessionPrice] = None
    note: NoteText = None
    court_status: LeftOut[CourtStatus] = None
    court_confirmation: NoteText = None
    court_id: LeftOut[str] = None
    repeat: LeftOut[OnceEvery] = None
    allow_overlap: bool = False
    remove_empty: bool = False


class MoveSession(UpdateSession):
    pass


class AddOfferingDate(Body):
    date: Day
    allow_overlap: bool = False
    remove_empty: bool = False


class ArchiveOffering(Body):
    cancel_booked: bool = False


class CancelDay(Body):
    reason: DayText = None
