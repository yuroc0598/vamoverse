import re
from typing import Annotated, Literal, Self

from pydantic import BeforeValidator, ConfigDict, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE as BlankNone
from app.core.fields import DATE, EMAIL, NEVER_NULL, TIME, ClockTime, Day, LeftOut, Price, Refusal, is_in_reach, says
from app.domains.bookings.types_cancel import CancelReasonKey
from app.shared.types import PayMethod
from app.shared.wording import SKILLS

type Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]

type Audience = Literal["adults", "juniors", "all"]

type HostingScope = Literal["upcoming", "past", "drafts"]

type EventKindFilter = Literal["camp", "match"] | None

MAX_EVENT_CAPACITY = 500

MAX_OPTIONS = 10

MAX_DAYS = 120

Name80 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]

AgeYear = Annotated[int, Field(ge=1, le=99)]

Capacity = Annotated[int, Field(ge=1, le=MAX_EVENT_CAPACITY)]


def _distinct(values: list[str] | None) -> list[str] | None:
    return list(dict.fromkeys(values)) if isinstance(values, list) else values


def _sorted_unique(values: object) -> object:
    return sorted(set(values)) if isinstance(values, list) else values


def _skill_order(values: object) -> object:
    return [skill for skill in SKILLS if skill in values] if isinstance(values, list) else values


def _is_instant(value: str) -> bool:
    return re.fullmatch(rf"{DATE}T{TIME}(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)", value) is not None and is_in_reach(value)


InstantText = Annotated[str, says(_is_instant, "Check this field.")]


class EventLevel(Body):
    system: Literal["utr", "ntrp", "wtn"] | None = None
    min: float | None = None
    max: float | None = None
    tiers: Annotated[list[Tier] | None, Field(max_length=8, description="Levels without a rating system."), BeforeValidator(_distinct)] = None
    require_linked_rating: LeftOut[Annotated[bool, Field(description="Require a linked rating instead of self-reported.")]] = None


class Division(Body):
    format: Literal["singles", "doubles"]
    gender: Literal["boys", "girls", "men", "women", "mixed", "open"]
    age_min: AgeYear | None = None
    age_max: AgeYear | None = None
    level: EventLevel | None = None


class EventOption(Body):
    id: LeftOut[Annotated[str, Field(description="The existing group id when changing an event. Leave out for a new group.")]] = None
    label: Name80
    price_cents: Annotated[Price, Field(description="Cents. Zero with no methods means free.")]
    early_price_cents: Price | None = None
    early_until: Annotated[Day | None, Field(description="Both or neither: an early price needs an end date.")] = None
    dates: Annotated[
        list[Day] | None, Field(max_length=MAX_DAYS, description="Day dates in the schedule. Leave out for all days."), BeforeValidator(_sorted_unique)
    ] = None
    capacity: Annotated[Capacity | None, Field(description="Seats in this group. Leave out for the event capacity.")] = None
    division: Annotated[Division | None, Field(description="Matches only.")] = None


class Schedule(Body):
    start_date: Day
    end_date: Day
    weekdays: Annotated[
        list[Annotated[int, Field(ge=0, le=6)]] | None, BeforeValidator(_distinct), Field(description="0 is Sunday. Leave out for every day.")
    ] = None
    start_time: ClockTime
    end_time: ClockTime


class RefundRule(Body):
    full_refund_days_before: Annotated[int, Field(ge=0, le=60, description="Days before the start that still get a full refund.")]
    late_refund_pct: Annotated[int, Field(ge=0, le=100, description="Percent refunded after that.")]


class FullPrice(Body):
    mode: Literal["full"]
    price_cents: Price


class PerDayPrice(Body):
    mode: Annotated[Literal["per_day"], Field(description="Per-day pricing is not available yet.")]
    price_per_day_cents: Price


class DayPlan(Body):
    date: Day
    skills: Annotated[list[str], Field(max_length=8, description="Up to 8 skills, sorted into the canonical skill order."), BeforeValidator(_skill_order)]


class NewEvent(Body):
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "kind": "camp",
                    "title": "Summer Camp",
                    "capacity": 20,
                    "schedule": {"startDate": "2026-07-06", "endDate": "2026-07-10", "startTime": "09:00", "endTime": "12:00"},
                    "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                    "methods": [],
                    "options": [{"label": "Whole camp", "priceCents": 0}],
                }
            ]
        }
    )
    kind: Annotated[Literal["camp", "match"], Field(description="Camps have days and price groups, matches have divisions and draws.")] = "camp"
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    description: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=4000), BlankNone] = None
    audience: Annotated[Audience, Field(description="Who may sign up. Juniors need your safety check.")] = "adults"
    court_id: Annotated[str | None, Field(description="One of your courts. Leave out to type a place name instead.")] = None
    location_name: Annotated[
        str | None, StringConstraints(strip_whitespace=True, max_length=120), BlankNone, Field(description="Place name when no court is set.")
    ] = None
    location_note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=500), BlankNone] = None
    methods: Annotated[list[PayMethod], Field(max_length=4, description="How families can pay. Empty means the event is free.")] = Field(default_factory=list)
    capacity: Annotated[Capacity | None, Field(description="Seats for the whole event. Leave out in a draft.")] = None
    age_min: AgeYear | None = None
    age_max: AgeYear | None = None
    level: EventLevel | None = None
    signup_deadline: Annotated[InstantText | None, Field(description="Last moment to sign up, as an ISO instant.")] = None
    refund: Annotated[RefundRule | None, Field(description="Refund rule. Leave out in a draft.")] = None
    listed: Annotated[bool, Field(description="Whether the event shows in search.")] = True
    bring: Annotated[
        str | None, StringConstraints(strip_whitespace=True, max_length=1000), BlankNone, Field(description="What to bring, shown to families. Camps only.")
    ] = None
    schedule: Annotated[Schedule | None, Field(description="Days and times. Leave out in a draft.")] = None
    options: Annotated[
        LeftOut[list[EventOption]], Field(min_length=1, max_length=MAX_OPTIONS, description="Price groups for camps, divisions for matches.")
    ] = None
    pricing: Annotated[FullPrice | PerDayPrice | None, NEVER_NULL, Field(discriminator="mode")] = None
    waiver_body: Annotated[
        str | None,
        StringConstraints(strip_whitespace=True, max_length=20000),
        BlankNone,
        Field(description="Shown at sign-up. Each edit is a new version."),
    ] = None
    day_plan: Annotated[LeftOut[list[DayPlan]], Field(max_length=MAX_DAYS)] = None


class EventChanges(Body):
    title: LeftOut[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120), Field(description="The event name.")]] = None
    description: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=4000), BlankNone] = None
    audience: LeftOut[Audience] = None
    court_id: Annotated[str | None, Field(description="One of your courts. Leave out to type a place name instead.")] = None
    location_name: Annotated[
        str | None, StringConstraints(strip_whitespace=True, max_length=120), BlankNone, Field(description="Place name when no court is set.")
    ] = None
    location_note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=500), BlankNone] = None
    methods: Annotated[LeftOut[list[PayMethod]], Field(max_length=4)] = None
    capacity: LeftOut[Capacity] = None
    age_min: Annotated[int | None, Field(ge=1, le=99)] = None
    age_max: Annotated[int | None, Field(ge=1, le=99)] = None
    level: EventLevel | None = None
    signup_deadline: InstantText | None = None
    refund: LeftOut[RefundRule] = None
    listed: LeftOut[bool] = None
    bring: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=1000), BlankNone] = None
    options: Annotated[LeftOut[list[EventOption]], Field(min_length=1, max_length=MAX_OPTIONS)] = None
    pricing: Annotated[FullPrice | PerDayPrice | None, NEVER_NULL, Field(discriminator="mode")] = None
    schedule: LeftOut[Schedule] = None
    day_plan: Annotated[LeftOut[list[DayPlan]], Field(max_length=MAX_DAYS)] = None


def _check_email(value: object) -> object:
    if value is None:
        return None
    if not isinstance(value, str) or not re.search(EMAIL, value):
        raise Refusal("Check this field.")
    return value


class HostInvite(Body):
    email: Annotated[str | None, BeforeValidator(_check_email), Field(description="Email invites are no longer supported.")] = None
    phone: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=32), Field(description="Exactly one of email, phone, or user id.")] = None
    user_id: str | None = None

    @model_validator(mode="after")
    def _one_contact(self) -> Self:
        given = [self.email, (self.phone or "").strip(), self.user_id]
        if sum(map(bool, given)) != 1:
            raise Refusal("Choose a co-host by name, @username, or phone")
        return self


class AnswerHostInvite(Body):
    accept: Annotated[bool, Field(description="True to accept, false to decline.")]


class WaiverText(Body):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000), Field(description="The waiver text families agree to.")]


class CancelReason(Body):
    reason: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=300), BlankNone, Field(description="Shown to everyone who is told.")] = (
        None
    )
    reason_key: Annotated[CancelReasonKey | None, Field(description="Why, from the list. Old clients send only reason.")] = None
    note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=120), BlankNone, Field(description="An extra line with the reason.")] = None
    version: Annotated[str | None, Field(description="The version from the preview. Show the preview first and send its version.")] = None


class PlayerInviteToEvent(Body):
    player_id: Annotated[str, Field(description="The player to invite.")]


class PhoneInviteToEvent(Body):
    phone: Annotated[str, StringConstraints(min_length=7, max_length=20), Field(description="The mobile number to text.")]
    name: Annotated[
        str | None, StringConstraints(strip_whitespace=True, max_length=80), BlankNone, Field(description="Who to address when they have no account yet.")
    ] = None


class PairWith(Body):
    partner_registration_id: Annotated[str, Field(description="The other doubles entrant in the same division.")]


class DayPlanPost(Body):
    skills: Annotated[list[str], Field(min_length=1, max_length=8, description="At least one skill, kept in the order you send.")]
    note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=120), Field(description="At most 120 characters.")] = None


class DrawFormat(Body):
    format: Annotated[Literal["single_elimination", "round_robin"], Field(description="Single elimination or round robin.")]
    seeding: Annotated[Literal["rating", "random"], Field(description="Seed by rating or shuffle at random.")]


class SeedOrder(Body):
    order: Annotated[list[str], Field(min_length=2, max_length=128, description="Entry keys, best first. Every entry exactly once.")]


class MatchSchedule(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"startsAt": None, "courtLabel": "Court 1"}]})
    starts_at: Annotated[InstantText | None, Field(description="ISO instant of the start, or null to clear the time.")]
    court_label: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=40), BlankNone, Field(description="Free text, or null to clear.")]


class ResultSet(Body):
    a: Annotated[int, Field(ge=0, le=7, description="Games won by side A.")]
    b: Annotated[int, Field(ge=0, le=7, description="Games won by side B.")]
    tiebreak: Annotated[int | None, Field(ge=0, le=99, description="Tiebreak points, when the set went to a tiebreak.")] = None


class ResultTiebreak(Body):
    a: Annotated[int, Field(ge=0, le=99)]
    b: Annotated[int, Field(ge=0, le=99)]


class MatchResult(Body):
    outcome: Annotated[Literal["completed", "retired", "walkover", "default"], Field(description="How the match ended.")]
    winner: Annotated[Literal["a", "b"], Field(description="Which side won: A or B.")]
    sets: Annotated[list[ResultSet] | None, Field(max_length=5)] = None
    match_tiebreak: Annotated[ResultTiebreak | None, Field(description="Deciding tiebreak, when played instead of a final set.")] = None
