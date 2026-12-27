from __future__ import annotations

from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.core.unset import Unset
from app.domains.accounts.types import Rating
from app.domains.payments.types import PayHow
from app.shared.types import PayMethod


class Certification(TypedDict):
    id: str
    name: str
    level: str | None
    yearEarned: int | None
    expiresOn: str | None
    proofUrl: str | None
    expired: bool


class PublicCertification(TypedDict):
    name: str
    level: str | None
    yearEarned: int | None
    expiresOn: str | None
    proofUrl: str | None


class Court(TypedDict):
    id: str
    name: str
    address: str | None
    notes: str | None
    bookingUrl: str | None
    bookingNote: str | None
    active: bool
    latitude: float | None
    longitude: float | None
    placeId: str | None
    sortOrder: int


class TimeOff(TypedDict):
    id: str
    startsAt: Instant
    endsAt: Instant
    weekly: bool
    until: str | None
    note: str | None


class SavedHour(TypedDict):
    weekday: int
    startTime: str
    endTime: str
    courtId: str | None


class HoursState(TypedDict):
    timezone: str
    gapMinutes: int
    hours: list[SavedHour]


class CoachTodoRow(TypedDict):
    kind: str
    text: str
    actionLabel: str | None
    href: str
    bookingId: str | None
    registrationId: str | None
    sessionId: str | None
    eventId: str | None


class CoachTodo(TypedDict):
    title: str
    rows: list[CoachTodoRow]


class ClaimRow(TypedDict):
    payerName: str
    text: str
    playerName: str
    title: str
    bookingId: str | None
    registrationId: str | None
    sessionId: str | None
    eventId: str | None


class WaitingRow(TypedDict):
    bookingId: str | None
    registrationId: str | None
    sessionId: str | None
    eventId: str | None
    playerName: str
    title: str


class BlockOccurrence(TypedDict):
    id: str
    startsAt: Instant
    endsAt: Instant
    note: str | None
    weekly: bool


class MyPageVisibility(TypedDict):
    showCredentials: bool
    showUpcoming: bool


class MyPageUpdate(TypedDict):
    showCredentials: bool | Unset
    showUpcoming: bool | Unset


class MyPageWithHidden(MyPageVisibility):
    hiddenSessionIds: list[str]
    hiddenEventIds: list[str]
    hiddenOfferingIds: list[str]


class MyPageFilter(TypedDict):
    showCredentials: bool
    showUpcoming: bool
    hidden: set[str]
    hiddenEvents: set[str]


class MyPageState(MyPageWithHidden):
    upcoming: list[MyPageUpcomingSession]


class MyPageUpcomingSession(TypedDict):
    hidden: bool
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


class ProviderSettings(TypedDict):
    id: str
    userId: str
    slug: str
    displayName: str
    offersCoaching: bool
    offersHitting: bool
    headline: str | None
    bio: str | None
    roleLabel: str | None
    homeArea: str | None
    timezone: str
    ratePrivateCents: int | None
    rateJuniorPrivateCents: int | None
    rateSemiPrivateCents: int | None
    rateGroupCents: int | None
    groupCapacity: int | None
    rateHittingCents: int | None
    privateMinutes: int | None
    hittingMinutes: int | None
    showCredentials: bool
    showUpcoming: bool
    cancelWindowHours: float
    lateCancelFeePct: int
    noShowFeePct: int
    listed: bool
    plan: Literal["pro", "free"]
    planStatus: Literal["active", "past_due", "canceled"] | None
    chargesEnabled: bool
    payoutsEnabled: bool
    stripeAccountId: str | None
    safetyStatus: Literal["none", "pending", "verified", "rejected"]


class DefaultStart(TypedDict):
    date: str
    time: str


class CoachSettings(ProviderSettings):
    payHow: PayHow
    defaultStart: DefaultStart
    weeklyCardText: str


class PublicProvider(TypedDict):
    id: str
    slug: str
    displayName: str
    username: str
    avatarUrl: str | None
    offersCoaching: bool
    offersHitting: bool
    headline: str | None
    bio: str | None
    roleLabel: str
    homeArea: str | None
    aboutMe: str | None
    timezone: str
    ratePrivateCents: int | None
    rateJuniorPrivateCents: int | None
    rateSemiPrivateCents: int | None
    rateGroupCents: int | None
    rateHittingCents: int | None
    privateMinutes: int | None
    hittingMinutes: int | None
    cancelWindowHours: float
    lateCancelFeePct: int
    noShowFeePct: int
    safetyVerified: bool
    acceptsPayments: bool
    certifications: list[PublicCertification]
    ratings: list[Rating]
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None


class PendingSafety(TypedDict):
    providerId: str
    name: str
    email: str | None
    evidence: str | None
    submittedAt: Instant


type StepKey = Literal["pay", "hours", "offer", "cancel", "page"]


class SetupStep(TypedDict):
    key: StepKey
    title: str
    text: str
    done: bool
    required: bool
    path: str


class ShareLink(TypedDict):
    url: str
    text: str
    label: str


class SetupFlow(TypedDict):
    title: str
    steps: list[SetupStep]
    openTimes: bool
    canTakeBookings: bool
    missing: list[StepKey]
    share: ShareLink


class SetupOption(TypedDict):
    label: str
    href: str


class SetupItem(TypedDict):
    key: Literal["getPaid", "firstLesson", "share"]
    title: str
    text: str
    done: bool
    actionLabel: str
    href: str
    options: NotRequired[list[SetupOption]]


class CoachSetup(TypedDict):
    title: str
    items: list[SetupItem]
    share: ShareLink


class OfferingVisibility(TypedDict):
    offeringId: str
    visible: bool
