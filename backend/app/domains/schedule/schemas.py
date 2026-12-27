from typing import Annotated, Literal, Self

from pydantic import AfterValidator, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, ClockTime, Day, LeftOut, Refusal, SessionPrice, says, text_up_to
from app.domains.bookings.types_cancel import CancelReasonKey
from app.shared.wording import AGE_RANGE_MAX, AGE_RANGE_MIN, ERROR_REASONS

SessionScope = Literal["upcoming", "past"]
Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]
PayMethod = Literal["card", "venmo", "zelle", "cash"]
Kind = Literal["private", "semi_private", "group", "hitting"]
Audience = Literal["adults", "juniors", "all"]
Visibility = Literal["public", "clients", "invite"]
CardTiming = Literal["at_booking", "after_session", "day_before"]
SkipKeep = Literal["skip", "keep"]
OnceEvery = Literal["once", "every_week"]
CourtStatus = Literal["unknown", "walk_up", "booked", "needs_booking"]
Discipline = Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"]
ChatMode = Literal["one", "dates"]
ArchiveWeeks = Literal[0, 1, 2, 4, 8]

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


def _at_most(longest: int) -> BeforeValidator:
    def check(value: object) -> object:
        if isinstance(value, list) and len(value) > longest:
            raise Refusal(ERROR_REASONS["invalid_input"])
        return value

    return BeforeValidator(check)


def _each_once(value: list | None) -> list | None:
    return list(dict.fromkeys(value)) if value else None


Weekdays = Annotated[list[Weekday] | None, _at_most(7), AfterValidator(_each_once), AfterValidator(lambda days: days and sorted(days))]
Tiers = Annotated[list[Tier] | None, _at_most(8), AfterValidator(_each_once)]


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
    chat: LeftOut[ChatMode] = None
    archive_after_weeks: ArchiveWeeks | None = None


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
    lesson_request_id: str | None = None
    allow_overlap: bool = False
    remove_empty: bool = False
    skip_event_days: bool = False
    holidays: SkipKeep | None = None
    chat: ChatMode = "one"
    archive_after_weeks: ArchiveWeeks | None = 2


class UpdateSession(Body):
    date: LeftOut[Day] = None
    start_time: LeftOut[ClockTime] = None
    duration_minutes: LeftOut[Long] = None
    capacity: LeftOut[Capped] = None
    version: str | None = None
    price_cents: LeftOut[SessionPrice] = None
    note: NoteText = None
    court_status: LeftOut[CourtStatus] = None
    court_confirmation: NoteText = None
    court_id: LeftOut[str] = None
    location_name: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=120)] = None
    repeat: LeftOut[OnceEvery] = None
    allow_overlap: bool = False
    remove_empty: bool = False
    level_system: Literal["utr", "ntrp", "wtn"] | None = None
    level_min: float | None = None
    level_max: float | None = None
    level_tiers: Tiers = None
    age_min: Age = None
    age_max: Age = None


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
    reason_key: CancelReasonKey | None = None
    note: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = None
    version: Annotated[str | None, Field(description="The version from the preview. Show the preview first and send its version.")] = None


ReasonKey = Literal["court_availability", "weather", "sick", "injury", "work_school", "other", "new_time_doesnt_work", "new_place_doesnt_work"]
IfDeclined = Literal["keep", "cancel"]
MoveNote = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=120), BLANK_IS_NONE]


class CoachMovePlace(Body):
    court_id: str | None = None
    text: Annotated[str | None, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] = None

    @model_validator(mode="after")
    def _one_place(self) -> Self:
        if self.court_id is not None and self.text is not None:
            raise Refusal("Pick a court or a place name, not both.")
        return self


class CoachMoveWish(Body):
    session_id: str | None = None
    day_id: str | None = None
    scope: Literal["one", "from_then_on"] = "one"
    date: LeftOut[Day] = None
    start_time: LeftOut[ClockTime] = None
    duration_minutes: LeftOut[Long] = None
    place: CoachMovePlace | None = None

    @model_validator(mode="after")
    def _one_target(self) -> Self:
        if bool(self.session_id) == bool(self.day_id):
            raise Refusal("Move one session or one camp day.")
        return self


class CoachMovePreviewAsk(Body):
    wish: CoachMoveWish


class CoachMoveAsk(Body):
    wish: CoachMoveWish
    version: str
    reason_key: ReasonKey | None = None
    note: MoveNote = None
    if_declined: IfDeclined | None = None
    allow_overlap: bool = False
    supersedes: str | None = None


class CoachMoveNow(Body):
    wish: CoachMoveWish
    version: str
    reason_key: ReasonKey | None = None
    note: MoveNote = None
    allow_overlap: bool = False
    supersedes: str | None = None


class CoachRequestMoveNow(Body):
    version: str
    seen_answered: Annotated[int, Field(ge=0, description="Accepted plus declined when the question opened.")]


class CoachRetract(Body):
    version: str


class CoachMoveAnswer(Body):
    version: Annotated[str, Field(description="The version on the card the coach saw.")]
    choice: Annotated[Literal["yes", "no"], Field(description="Accept or decline the player's request.")]
