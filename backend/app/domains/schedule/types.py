from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.bookings.types_cancel import CancelReasonKey, CoachCancelPreview, SessionCancelSummary
from app.domains.bookings.types_move import MoveCard
from app.domains.coaches.types import PublicProvider
from app.domains.events.types import EventCard, MyEventState
from app.domains.progress.types import EditableFocus
from app.domains.settlement.types import Effects
from app.domains.students.types import PairBlockState
from app.shared.types import PayMethod

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.accounts.types import Player


class DayCancelItem(TypedDict):
    kind: Literal["lesson", "camp_day"]
    title: str
    timeText: str
    namesText: str
    text: str


class CardRefunds(TypedDict):
    count: int
    totalText: str


class DayRefund(TypedDict):
    name: str
    method: str
    amountText: str


class DayCancel(TypedDict):
    dayText: str
    lessons: int
    campDays: int
    told: int
    names: list[str]
    items: list[DayCancelItem]
    sessionsText: str
    cardRefunds: CardRefunds
    directRefunds: list[DayRefund]
    text: str
    effects: Effects


class DayCancelWhy(TypedDict, total=False):
    reasonKey: CancelReasonKey | None
    note: str | None
    version: str | None


class DayCancelPreview(TypedDict):
    dayText: str
    lessons: int
    campDays: int
    told: int
    names: list[str]
    items: list[DayCancelItem]
    sessionsText: str
    cardRefunds: CardRefunds
    directRefunds: list[DayRefund]
    text: str
    version: str
    question: CoachCancelPreview


class DayCancelDone(TypedDict):
    lessons: int
    campDays: int
    notified: int
    message: str


class UpdatedOffering(TypedDict):
    offering: Offering
    keptWithBookings: int
    notice: str | None
    eventOverlaps: list[EventOverlap]
    message: str


class MovedOffering(TypedDict):
    offering: Offering
    keptWithBookings: int
    notice: str | None
    eventOverlaps: list[EventOverlap]
    timeChanged: bool
    message: str


class ArchivedOffering(TypedDict):
    keptWithBookings: int
    cancelledCount: int
    message: str
    goTo: str


class StoppedSeries(TypedDict):
    keptWithBookings: int
    cancelledCount: int
    message: str
    effects: Effects


class StopRow(TypedDict):
    playerName: str
    payerName: str
    payMethod: PayMethod | None
    priceCents: int
    sentCents: int | None
    sentMethod: str | None
    status: NotRequired[str]
    sessionId: str
    startsAt: datetime
    timezone: str
    payerId: NotRequired[str]
    bookingId: str
    paymentStatus: str
    cardLeftCents: NotRequired[int]
    cardCents: NotRequired[int]
    cardTiming: NotRequired[Literal["at_booking", "after_session", "day_before"] | None]
    sentAt: str | Instant | None
    notReceivedAt: str | Instant | None


class AddedOfferingDate(TypedDict):
    sessionId: str
    message: str


class RemovedEmptyDates(TypedDict):
    removed: int
    message: str


class Booked(TypedDict):
    bookingId: str
    name: str
    payer: str
    self: bool
    sessionId: str
    paidByCard: bool
    startsAt: Instant
    endsAt: Instant
    timezone: str


class MovePreview(TypedDict):
    affected: list[AffectedBooking]
    paidByCard: list[str]
    changeText: str | None
    text: str


class Offering(TypedDict):
    id: str
    providerId: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    title: str
    description: str | None
    discipline: Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"] | None
    audience: Literal["adults", "juniors", "all"]
    ageMin: float | None
    ageMax: float | None
    capacity: int
    priceCents: int
    methods: list[PayMethod]
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    acceptsCredits: bool
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    visibility: Literal["invite", "public", "clients"]
    courtId: str | None
    locationName: str | None
    locationNote: str | None
    timezone: str
    startDate: str
    startTime: str
    durationMinutes: int
    slotsPerDay: int
    repeatWeekdays: list[int] | None
    repeatEveryWeeks: int
    endDate: str | None
    status: Literal["active", "archived"]
    chat: Literal["one", "dates"]
    archiveAfterWeeks: int | None


class ExtendCandidate(Offering):
    generatedThrough: str | None


class OfferingFields(TypedDict):
    title: str
    description: str | None
    ageMin: float | None
    ageMax: float | None
    priceCents: int
    capacity: int
    startDate: str
    endDate: str | None
    startTime: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    audience: Literal["adults", "juniors", "all"]
    courtId: str | None
    locationName: str | None
    locationNote: str | None
    methods: list[PayMethod]
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    durationMinutes: int
    slotsPerDay: int
    repeatWeekdays: list[int] | None
    repeatEveryWeeks: int
    discipline: Literal["singles", "doubles", "mens_doubles", "womens_doubles", "mixed_doubles"] | None
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    acceptsCredits: bool
    visibility: Literal["invite", "public", "clients"]


class GapRow(TypedDict):
    startsAt: datetime
    status: str
    seriesCancel: bool
    reason: str | None


class StudentRef(TypedDict):
    playerId: str


class SeriesGap(TypedDict):
    startsAt: Instant
    text: str
    date: str
    addBackLabel: str | None


class EventOverlap(TypedDict):
    eventId: str
    title: str
    date: str


class Busy(TypedDict):
    startsAt: IsoInstant | Instant
    endsAt: IsoInstant | Instant


class OfferingUpdate(TypedDict):
    offering: Offering
    keptWithBookings: int
    notice: str | None
    eventOverlaps: list[EventOverlap]
    effects: Effects
    told: list[str]
    timeChanged: bool
    placeChanged: bool


class OverlapChoice(TypedDict):
    allowOverlap: NotRequired[bool]
    allowBookedOverlap: NotRequired[bool]
    removeEmpty: NotRequired[bool]
    ignoreKeptOf: NotRequired[str]
    skipEventDays: NotRequired[bool]
    events: NotRequired[bool]
    holidays: NotRequired[Literal["skip", "keep"] | None]


class RecurrenceSpec(TypedDict):
    timezone: str
    startDate: str
    startTime: str
    durationMinutes: int
    slotsPerDay: int
    repeatWeekdays: list[int] | None
    repeatEveryWeeks: int
    endDate: str | None


class Occurrence(TypedDict):
    startsAt: Instant
    endsAt: Instant


class SeriesDate(TypedDict):
    id: str
    startsAt: Instant
    endsAt: Instant
    originalStartsAt: Instant | None
    detached: bool
    booked: bool


class PlacedDate(TypedDict):
    startsAt: Instant
    endsAt: Instant
    originalStartsAt: Instant | None
    detached: bool


class CreatedResult[T](TypedDict):
    offering: Offering
    sessionsCreated: int
    eventOverlaps: list[EventOverlap]
    extra: T


class CreatedSessions(TypedDict):
    sessionId: str | None
    booking: PlacedInvite | None
    booked: int
    textInviteId: str | None


class CreatedExtra(CreatedSessions):
    threadId: str | None


class Family(TypedDict):
    userId: str
    bookingIds: list[str]
    you: bool
    name: str
    providerName: str


class SessionView(TypedDict):
    id: str
    offeringId: str
    providerId: str
    providerUserId: str
    providerSlug: str
    providerName: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    title: str
    description: str | None
    discipline: str | None
    audience: Literal["adults", "juniors", "all"]
    visibility: Literal["invite", "public", "clients"]
    startsAt: Instant
    endsAt: Instant
    timezone: str
    capacity: int
    priceCents: int
    methods: list[PayMethod]
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    takesCards: bool
    acceptsCredits: bool
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    ageMin: int | None
    ageMax: int | None
    status: Literal["cancelled", "completed", "scheduled"]
    oneTime: bool
    offeringStatus: Literal["active", "archived"]
    started: bool
    cancelReason: str | None
    cancelReasonKey: str | None
    cancelNote: str | None
    courtStatus: Literal["unknown", "booked", "walk_up", "needs_booking"]
    courtConfirmation: str | None
    courtId: str | None
    locationName: str | None
    locationAddress: str | None
    locationNote: str | None
    courtBookingUrl: str | None
    courtBookingNote: str | None
    note: str | None
    seatsTaken: int
    waitlistCount: int
    requestedCount: int
    invitedCount: int
    offeredCount: NotRequired[int]
    eventId: str | None
    optionId: str | None
    eventTitle: str | None
    cancelWindowHours: float
    lateCancelFeePct: int
    noShowFeePct: int


class SessionActions(TypedDict):
    change: bool
    cancel: bool
    rainOut: bool
    addStudent: bool
    addEveryWeek: bool
    editSeries: bool


class SessionInvitee(TypedDict):
    bookingId: str | None
    inviteId: str | None
    name: str
    kid: str | None
    phone: str | None


class ManagedSession(TypedDict):
    ended: bool
    invitees: list[SessionInvitee]
    isInvite: bool
    seatsText: str
    queueText: str | None
    whoText: str | None
    inviteText: str | None
    cancelConfirm: str | None
    rainOutConfirm: str | None
    focus: EditableFocus | None
    actions: SessionActions
    changeCounts: ChangeCounts
    moveRequest: MoveCard | None
    clash: str | None
    id: str
    offeringId: str
    providerId: str
    providerUserId: str
    providerSlug: str
    providerName: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    title: str
    description: str | None
    discipline: str | None
    audience: Literal["adults", "juniors", "all"]
    visibility: Literal["invite", "public", "clients"]
    startsAt: Instant
    endsAt: Instant
    timezone: str
    capacity: int
    priceCents: int
    methods: list[PayMethod]
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    takesCards: bool
    acceptsCredits: bool
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    ageMin: int | None
    ageMax: int | None
    status: Literal["cancelled", "completed", "scheduled"]
    oneTime: bool
    offeringStatus: Literal["active", "archived"]
    started: bool
    cancelReason: str | None
    cancelReasonKey: str | None
    cancelNote: str | None
    courtStatus: Literal["unknown", "booked", "walk_up", "needs_booking"]
    courtConfirmation: str | None
    courtId: str | None
    locationName: str | None
    locationAddress: str | None
    locationNote: str | None
    courtBookingUrl: str | None
    courtBookingNote: str | None
    note: str | None
    seatsTaken: int
    waitlistCount: int
    requestedCount: int
    invitedCount: int
    offeredCount: NotRequired[int]
    eventId: str | None
    optionId: str | None
    eventTitle: str | None
    cancelWindowHours: float
    lateCancelFeePct: int
    noShowFeePct: int
    cancelSummary: NotRequired[SessionCancelSummary | None]


type MySessionState = Literal["offered", "invited", "requested", "waitlisted", "booked"]


class OfferedSession(TypedDict):
    id: str
    offeringId: str | None
    eventId: str | None
    title: str
    kind: Literal["private", "semi_private", "group", "hitting", "camp", "tournament"]
    startsAt: Instant
    endsAt: Instant
    timezone: str
    status: Literal["cancelled", "published", "completed", "scheduled"]
    totalCents: int
    receivedCents: int
    counterpart: str | None
    bookingAmountCents: int | None
    unsettled: bool


class StopPreview(TypedDict):
    title: str
    body: str
    bookedCount: int
    cancelLabel: str | None
    keepLabel: str | None
    backLabel: str


class PlacedInvite(TypedDict):
    id: str
    status: str


class Invitee(TypedDict):
    player: Player | None
    phone: str | None
    account: Player | None
    blocked: bool
    connected: bool
    one_time: bool
    for_someone: bool


class OnlyFor(TypedDict):
    playerId: str | None
    name: str | None
    text: str
    phoneText: str | None
    bookerName: str | None


class CreatedOffering(TypedDict):
    offering: Offering
    sessionsCreated: int
    eventOverlaps: list[EventOverlap]
    sessionId: str | None
    booking: PlacedInvite | None
    booked: int
    onlyFor: OnlyFor | None
    message: str


class PublicSeriesMove(TypedDict):
    effects: Effects
    told: dict[str, bool]
    fresh: list[str]
    notices: list[str]


class SessionEditResult(TypedDict):
    session: SessionView
    moved: bool
    courtChanged: bool
    repeat: Literal["once", "every_week"]
    futureSessions: int
    courtId: str | None


class SessionLimitSave(TypedDict):
    sessionId: str
    capacity: int
    booked: int
    offeredCount: int
    offeredTo: list[str]
    message: str


class AppliedSessionChange(SessionEditResult):
    notified: int
    limitSave: NotRequired[SessionLimitSave]


class AddedDate(TypedDict):
    sessionId: str
    told: list[str]


class SeriesRemoved(TypedDict):
    offeringId: str
    cancelledIds: list[str]


class AffectedBooking(TypedDict):
    bookingId: str
    name: str


class ChangeCounts(TypedDict):
    rev: str | None
    pending: int
    accepted: int
    declined: int


class SeriesListItem(Offering):
    label: str


class OfferingSession(SessionView):
    whoText: str | None
    statusLabel: str | None


class EmptyDates(TypedDict):
    count: int
    label: str
    confirm: str


class UsualFocus(EditableFocus):
    canEdit: bool


class CoachOffering(Offering):
    upcoming: list[OfferingSession]
    gaps: list[SeriesGap]
    emptyDates: EmptyDates | None
    upcomingTitle: str
    statusText: str | None
    inviteText: str | None
    usualFocus: UsualFocus | None


class SeriesRow(TypedDict):
    id: str
    title: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    description: str | None
    visibility: Literal["invite", "public", "clients"]
    timezone: str
    startTime: str
    repeatWeekdays: list[int] | None
    priceCents: int
    capacity: int
    audience: Literal["adults", "juniors", "all"]
    status: Literal["active", "archived"]
    providerId: str
    providerName: str
    providerSlug: str


class SeriesSession(OfferingSession):
    mine: MySessionState | None


class SeriesView(TypedDict):
    series: SeriesRow
    sessions: list[SeriesSession]
    signedOutNote: str | None


class ScheduleCourt(TypedDict):
    id: str
    name: str


class MineChild(TypedDict):
    firstName: str


class PublicSession(SessionView):
    mine: NotRequired[MySessionState | None]
    mineChild: NotRequired[MineChild | None]


class CoachEvent(EventCard):
    mine: NotRequired[MyEventState | None]


class CoachSchedule(TypedDict):
    provider: PublicProvider
    openTimes: bool
    canTakeBookings: bool
    sessions: list[PublicSession]
    events: list[CoachEvent]
    courts: list[ScheduleCourt]
    signedOutNote: str | None
    blocked: PairBlockState


@dataclass
class MoveBooked:
    t: Db
    provider_id: str
    offering_id: str
    current: Offering
    new: Offering
    ch: OverlapChoice
    notices: list[str]
    told: dict[str, bool]
    effects: Effects
    from_start: datetime | None


@dataclass
class EndOnly:
    t: Db
    provider_id: str
    offering_id: str
    current: Offering
    new: Offering
    ch: OverlapChoice
    told: dict[str, bool]
    skip_days: set[str]
    collect: Callable[[Effects], None]


@dataclass
class AdoptFresh:
    t: Db
    provider_id: str
    offering_id: str
    current: Offering
    new: Offering
    ch: OverlapChoice
    skip_days: set[str]
    notices: list[str]
    told: dict[str, bool]
    collect: Callable[[Effects], None]


@dataclass
class RebuildInvite:
    t: Db
    provider_id: str
    offering_id: str
    current: Offering
    new: Offering
    ch: OverlapChoice
    told: dict[str, bool]
    skip_days: set[str]
    collect: Callable[[Effects], None]


@dataclass
class FinishUpdate:
    t: Db
    provider_id: str
    offering_id: str
    current: Offering
    new: Offering
    before: list[SessionView]
    since: datetime
    kept_with_bookings: int
    notices: list[str]
    told: dict[str, bool]
    effects: Effects
