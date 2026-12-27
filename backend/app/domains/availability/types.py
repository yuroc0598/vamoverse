from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.core.db import Db
from app.domains.bookings.types import QuoteTerms
from app.domains.payments.types import HowToPay, PayOption

if TYPE_CHECKING:
    from app.domains.coaches.types import Court


class Fragment(TypedDict):
    fragmentId: str
    startsAt: IsoInstant
    endsAt: IsoInstant
    startTime: str
    endTime: str
    startOffset: str | None
    endOffset: str | None
    clipped: bool
    bookable: bool


class CourtResolution(TypedDict):
    intent: Literal["default", "explicit"]
    state: Literal["unavailable", "resolved", "none_listed"]
    id: str | None
    name: str | None


class OccurrenceSource(TypedDict):
    startsAt: IsoInstant
    endsAt: IsoInstant
    startTime: str
    endTime: str
    startOffset: str | None
    endOffset: str | None


class Occurrence(TypedDict):
    key: str
    ruleRef: str
    recurrence: Literal["weekly", "once"]
    collapsed: bool
    source: OccurrenceSource
    court: CourtResolution
    fragments: list[Fragment]


class OccupiedSpan(TypedDict):
    startsAt: IsoInstant
    endsAt: IsoInstant
    startsBeforeDay: bool
    endsAfterDay: bool
    startOffset: str | None
    endOffset: str | None


class BusySpan(TypedDict):
    id: str
    label: str
    weekly: bool
    startsAt: IsoInstant
    endsAt: IsoInstant
    startsBeforeDay: bool
    endsAfterDay: bool
    startOffset: str | None
    endOffset: str | None


class DayBase(TypedDict):
    date: str
    weekday: int
    past: bool
    startsAt: IsoInstant
    endsAt: IsoInstant
    busy: list[BusySpan]
    occupied: list[OccupiedSpan]


class TimeOffSpan(TypedDict):
    id: str
    weekly: bool
    start: float
    end: float
    faithful: bool


class SourceWindow(TypedDict):
    start: float
    end: float
    source: str


class SeenWindow(TypedDict):
    start: float
    end: float
    title: str
    kind: str


class DatedWindow(TypedDict):
    date: str
    start: float
    end: float


class AvailabilityDay(TypedDict):
    date: str
    weekday: int
    past: bool
    state: Literal["unknown", "known"]
    unknownBecause: Literal["length_missing", "role_required", "rules_overlap", "time_off_clock_change"] | None
    writable: bool
    blockable: bool
    startsAt: IsoInstant
    endsAt: IsoInstant
    occurrences: list[Occurrence]
    busy: list[BusySpan]
    occupied: list[OccupiedSpan]


class Prerequisite(TypedDict):
    step: Literal["offer"]
    reason: Literal["length_missing", "role_required"]
    role: Literal["private", "hitting"] | None


class Minimum(TypedDict):
    role: Literal["private", "hitting"] | None
    minutes: int | None
    privateMinutes: int | None
    hittingMinutes: int | None


class CourtEntry(TypedDict):
    id: str
    name: str


class Courts(TypedDict):
    state: Literal["known", "confirmed_empty"]
    orderedBy: Literal["name"]
    list: list[CourtEntry]


class Capability(TypedDict):
    allowed: bool
    blockedBy: list[str]


class Capabilities(TypedDict):
    create: Capability
    edit: Capability
    remove: Capability
    block: Capability


class AvailabilityRead(TypedDict):
    timezone: str
    asOf: IsoInstant
    revision: int
    role: Literal["private", "hitting"] | None
    prerequisite: Prerequisite | None
    minimum: Minimum
    gapMinutes: int
    courts: Courts
    capabilities: Capabilities
    days: list[AvailabilityDay]


class ProviderRow(TypedDict):
    revision: str
    userId: str
    offersCoaching: bool
    offersHitting: bool
    privateMinutes: int | None
    hittingMinutes: int | None
    gapMinutes: int


class RoleResolution(TypedDict):
    role: Literal["private", "hitting"] | None
    unknown: Literal["length_missing", "role_required"] | None


class ProviderTerms(TypedDict):
    userId: str
    offersCoaching: bool
    offersHitting: bool
    privateMinutes: int | None
    hittingMinutes: int | None
    ratePrivate: int | None
    rateJuniorPrivate: int | None
    rateHitting: int | None
    safety: str
    timezone: str
    cancelWindowHours: int
    lateCancelFeePct: int


type Scope = Literal["once", "every_week"]

type Recurrence = Literal["weekly", "once"]


class CourtIntent(TypedDict):
    explicit: bool
    courtId: str | None


class WriteScope(TypedDict):
    t: Db
    providerId: str
    role: Literal["private", "hitting"] | None
    now: NotRequired[Instant]


class CourtChoice(TypedDict):
    mode: str | None
    courtId: str | None


class PlannedInsert(TypedDict):
    recurrence: Recurrence
    date: str | None
    anchor: str | None
    startTime: str
    endTime: str
    court: CourtIntent
    copySkips: list[str]


class PlanBody(TypedDict):
    preValidation: bool
    deleteRule: bool
    addSkip: str | None
    inserts: list[PlannedInsert]


class PlanRule(TypedDict):
    recurrence: Recurrence
    startTime: str
    endTime: str
    anchor: str | None
    skips: list[str]
    court: CourtIntent


class Span(TypedDict):
    startsAt: Instant
    endsAt: Instant


class PlanRequest(TypedDict):
    zone: str
    date: str
    rule: PlanRule
    scope: Scope
    visible: Span
    next: Span | None
    court: CourtChoice


type BoundaryRole = Literal["new_endpoint", "retained_prefix_end", "retained_suffix_start"]


class PlanRefusal(TypedDict):
    reason: Literal["not_minute_aligned", "scope_unsupported", "end_before_start", "visible_outside_source", "fold_unrepresentable", "boundary_outside_day"]
    field: NotRequired[Literal["next.startsAt", "next.endsAt", "visible.startsAt", "visible.endsAt"]]
    role: NotRequired[Literal["new_endpoint", "retained_prefix_end", "retained_suffix_start"]]
    instant: NotRequired[str]
    wall: NotRequired[str]


type PlanResult = dict[str, Any]

type Endpoint = Literal["next.startsAt", "next.endsAt", "visible.startsAt", "visible.endsAt"]


class StoredHour(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    courtId: str | None
    courtExplicit: bool


class Interval(TypedDict):
    start: float
    end: float


class ActiveRule(TypedDict):
    ruleRef: str
    recurrence: Literal["weekly", "once"]
    startTime: str
    endTime: str
    courtId: str | None
    courtExplicit: bool


class HourInput(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    courtId: NotRequired[str | None]


class HourKey(TypedDict):
    weekday: int
    startTime: str


class HourChange(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    court: CourtIntent


class HourRefusal(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    skips: int


class WriteOutcome(TypedDict):
    unchanged: bool


class HoursChanges(TypedDict):
    blocked: Literal[False]
    keep: list[HourInput]
    update: list[HourChange]
    insert: list[HourChange]
    remove: list[HourKey]


class HoursBlocked(TypedDict):
    blocked: Literal[True]
    refusals: list[HourRefusal]


type HoursDiff = HoursChanges | HoursBlocked


class SlotQuote(TypedDict):
    priceCents: int
    payOptions: list[PayOption]
    suggestedMethod: str | None
    credits: int
    bookable: bool
    chargeAt: str | None
    cancelWindowHours: int
    lateCancelFeePct: int
    termsVersion: str
    terms: QuoteTerms
    howToPay: HowToPay | None


SlotOffer = TypedDict(
    "SlotOffer",
    {"p": str, "r": Literal["private", "hitting"], "s": str, "e": str, "c": str | None, "$": int, "m": int},
)
SlotClaims = TypedDict(
    "SlotClaims",
    {
        "p": str,
        "r": Literal["private", "hitting"],
        "s": str,
        "e": str,
        "c": str | None,
        "$": int,
        "m": int,
        "x": int,
    },
)


Window = Interval | SourceWindow | SeenWindow | DatedWindow


class OpenProvider(TypedDict):
    slug: str
    name: str
    photoUrl: str | None


class CanBook(TypedDict):
    ok: bool
    reason: str | None


class OpenSlot(TypedDict):
    slotToken: str
    startsAt: IsoInstant
    endsAt: IsoInstant
    courtId: str | None
    courtName: str | None
    priceCents: int
    priceText: str


class OpenDay(TypedDict):
    date: str
    slots: list[OpenSlot]


class OpenTimes(TypedDict):
    provider: OpenProvider
    role: Literal["private", "hitting"] | None
    timezone: str
    today: str
    lengthMinutes: int | None
    priceCents: int | None
    priceText: str | None
    canBook: CanBook
    days: list[OpenDay]
    nextAvailableDate: str | None


class OpenHead(TypedDict):
    provider: OpenProvider
    role: Literal["private", "hitting"] | None
    timezone: str
    today: str


class DayRange(TypedDict):
    from_: str
    to: str
    role: Literal["private", "hitting"] | None


class AvailabilityWrite(TypedDict):
    unchanged: bool
    revision: int
    asOf: IsoInstant
    days: list[AvailabilityDay]


class GapRead(AvailabilityRead):
    unchanged: bool


class HourRow(TypedDict):
    id: str | None
    weekday: int
    startTime: str
    endTime: str
    courtId: str | None
    courtExplicit: bool
    startsOn: str | None


class OnceRow(TypedDict):
    id: str
    onDate: str
    startTime: str
    endTime: str
    courtId: str | None
    courtExplicit: bool


class PersonalSpan(TypedDict):
    startsAt: datetime
    endsAt: datetime


class RuleRow(TypedDict):
    kind: Literal["weekly", "once"]
    id: str
    weekday: int
    startTime: str
    endTime: str
    courtId: str | None
    courtExplicit: bool
    startsOn: str | None


class Expansion(TypedDict):
    occurrences: list[DatedWindow]
    faithful: bool


class BlockSession(TypedDict):
    start: datetime
    end: datetime
    title: str | None


class BlockRule(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    startsOn: str | None
    id: str


class BlockSkip(TypedDict):
    weekday: int
    startTime: str
    onDate: str


class BlockOnce(TypedDict):
    date: str
    startTime: str
    endTime: str


class LoadedTarget(TypedDict):
    day: AvailabilityDay
    occ: Occurrence
    row: RuleRow
    read: AvailabilityRead


class TermsChoice(TypedDict):
    minutes: int | None
    priceCents: int | None
    offered: bool


@dataclass
class WeeklyHour:
    provider_id: str
    rule_id: str
    weekday: int
    start_time: str
    end_time: str
    court_id: str | None
    explicit: bool
    anchor: str | None


@dataclass
class DayBuild:
    day: str
    zone: str
    today: str
    rows_today: list[ActiveRule]
    unknown: Literal["length_missing", "role_required"] | None
    minutes: int | None
    courts: list[Court]
    booked: list[Interval]
    time_off: list[TimeOffSpan]
    unfaithful: list[Interval]
    gap: int
    earliest: int


@dataclass
class PlanDecision:
    ctx: WriteScope
    provider_id: str
    user_id: str
    zone: str
    ref: dict[str, str]
    scope: Scope
    choice: CourtChoice
    visible: Span
    coming: Span | None
    target: LoadedTarget


@dataclass
class SlotSearch:
    day: AvailabilityDay
    zone: str
    length: int
    price: int
    minutes: int
    provider_id: str
    role: Literal["private", "hitting"]
    own: bool
    now_ms: int
