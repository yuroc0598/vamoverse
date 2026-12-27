from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.payments.types import MarkPaidWays, PaidFix
from app.domains.progress.types import HistoryRow, Progress
from app.shared.format_lessons import OfferingKind
from app.shared.types import ContactRow

type StatusLabels = Mapping[str, str | Mapping[str, str]]

type PairBlockState = Literal["none", "byMe", "byThem"]
type OwedKind = Literal["private", "hitting", "semi_private", "group"]


class StudentHeader(TypedDict):
    ageText: str | None


class StudentChat(TypedDict):
    threadId: str
    title: str
    kind: str


class StudentAddableChat(TypedDict):
    threadId: str
    title: str


class ClientGroup(TypedDict):
    offeringId: str
    title: str
    kind: Literal["group"]


class Client(TypedDict):
    playerId: str
    playerName: str
    junior: bool
    age: int | None
    contactUserId: str
    contactName: str
    contactUsername: str
    ratingText: str | None
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: PickerRoleLabel
    photoUrl: str | None
    status: Literal["active", "archived"]
    source: str
    notes: str | None
    groups: list[ClientGroup]
    kinds: list[Literal["private", "group", "hitting", "camp"]]
    upcoming: int
    upcomingText: str
    whoText: str
    lastSessionAt: Instant | None
    lastEndedAt: Instant | None
    nextSessionAt: Instant | None
    owedCents: int


class StudentLesson(TypedDict):
    sessionId: str
    bookingId: str
    kind: OwedKind
    title: str
    weekdays: list[int]
    offeringId: str | None
    startsAt: datetime
    endsAt: datetime
    timezone: str
    status: str
    payMethod: str | None
    cardTiming: str | None
    paymentStatus: str
    windowHours: int
    unpaidCents: int
    priceCents: int


class GoneLesson(TypedDict):
    sessionId: str
    bookingId: str
    kind: OwedKind
    title: str
    startsAt: datetime
    endsAt: datetime
    timezone: str
    byCoach: bool
    booker: str


class PaidDbRow(TypedDict):
    bookingId: str | None
    registrationId: str | None
    title: str
    amountCents: int
    startsAt: datetime | None
    endsAt: datetime | None
    timezone: str | None
    startDate: str
    endDate: str
    paymentStatus: str
    payMethod: str | None
    cardCents: int
    openBackCents: int
    sentBackCents: int
    cardBackCents: int
    status: str
    removed: bool


class CampDbRow(TypedDict):
    eventId: str
    registrationId: str
    title: str
    kind: str
    startDate: str
    endDate: str
    schedEndDate: str | None
    timezone: str
    eventStatus: str
    status: str


class PrepaidDbRow(TypedDict):
    id: str
    kinds: list[OfferingKind]
    durationMinutes: int | None
    total: int
    used: int
    expiresAt: Instant | None


class CampDayRow(TypedDict):
    dayId: str
    eventId: str
    title: str
    kind: str
    startsAt: Instant
    endsAt: Instant
    timezone: str
    status: str


class ComingLesson(TypedDict):
    sessionId: str
    eventId: str | None
    title: str
    kind: Literal["private", "group", "hitting", "camp", "tournament"]
    whenText: str
    statusLabel: str


class ComingCamp(TypedDict):
    eventId: str
    registrationId: str
    title: str
    kind: Literal["camp", "tournament"]
    dateText: str
    over: bool
    statusLabel: str


class ComingRow(TypedDict):
    sessionId: str
    eventId: str | None
    bookingId: str | None
    kind: OwedKind | Literal["camp", "tournament"]
    title: str
    whenText: str
    statusLabel: str
    paymentText: str | None
    amountCents: int
    markPaidConfirm: str | None
    markPaidLabel: NotRequired[str]


class ComingUpRow(ComingRow, MarkPaidWays):
    pass


class ComingUp(TypedDict):
    title: str
    amountCents: int
    rows: list[ComingUpRow]


class OwedRow(TypedDict):
    bookingId: str | None
    registrationId: str | None
    title: str
    whenText: str
    amountCents: int
    markPaidConfirm: str
    path: str | None
    reportedText: str | None
    receivedConfirm: NotRequired[str | None]
    sentMethod: NotRequired[str | None]
    markPaidLabel: NotRequired[str]
    playerName: str


class NotPaidRow(OwedRow, MarkPaidWays):
    pass


class Owed(TypedDict):
    amountCents: int
    text: str
    rows: list[NotPaidRow]


class PaidRow(TypedDict):
    bookingId: str | None
    registrationId: str | None
    title: str
    whenText: str
    amountCents: int
    text: str
    fix: PaidFix | None


class Paid(TypedDict):
    title: str
    rows: list[PaidRow]


class PrepaidRow(TypedDict):
    id: str
    label: str
    kinds: list[OwedKind]
    durationMinutes: int | None
    left: int
    of: int
    text: str
    useByText: str | None
    expiresAt: Instant | None


class PrepaidClient(TypedDict):
    contactUserId: str
    junior: bool
    status: Literal["active", "archived"]


class Prepaid(TypedDict):
    title: str
    rows: list[PrepaidRow]


class ThreadTarget(TypedDict):
    playerId: str


class StudentPage(TypedDict):
    blocked: PairBlockState
    lessons: list[ComingLesson]
    camps: list[ComingCamp]
    campsTitle: str
    notPaid: Owed | None
    comingUp: ComingUp | None
    paid: Paid | None
    threadTarget: ThreadTarget
    history: list[HistoryRow]
    prepaid: Prepaid | None
    playerId: str
    playerName: str
    junior: bool
    age: int | None
    ageText: str | None
    contactUserId: str
    contactName: str
    contactUsername: str
    ratingText: str | None
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: PickerRoleLabel
    photoUrl: str | None
    status: Literal["active", "archived"]
    source: str
    notes: str | None
    groups: list[ClientGroup]
    groupChats: list[StudentChat]
    addableGroupChats: list[StudentAddableChat]
    kinds: list[Literal["private", "group", "hitting", "camp"]]
    upcoming: int
    upcomingText: str
    whoText: str
    lastSessionAt: Instant | None
    lastEndedAt: Instant | None
    nextSessionAt: Instant | None
    owedCents: int


class Invite(TypedDict):
    id: str
    name: str
    email: str | None
    phone: str | None
    phoneText: str | None
    createdAt: Instant
    subject: str
    message: str


class Failure(TypedDict):
    name: str
    reason: str


class ImportResult(TypedDict):
    added: int
    duplicates: int
    failed: list[Failure]
    skipped: list[str]


class ImportPreview(TypedDict):
    rows: list[ContactRow]
    skipped: list[str]
    ready: int
    repeated: int
    already: int


class CoachNextLesson(TypedDict):
    id: str
    ref: Literal["session", "day"]
    kind: str
    title: str
    startsAt: Instant
    childName: str | None


class MyCoachPack(TypedDict):
    id: str
    label: str
    left: int
    of: int
    expiresAt: Instant | None


class MyCoach(TypedDict):
    providerId: str
    slug: str
    name: str
    photoUrl: str | None
    headline: str | None
    offersCoaching: bool
    offersHitting: bool
    roleLabel: str
    nextLesson: CoachNextLesson | None
    prepaidLeft: int
    packs: list[MyCoachPack]
    bookPath: str
    messagePath: str | None


class GroupCreated(TypedDict):
    groupId: str
    threadId: str


class InvitePage(TypedDict):
    inviteUrl: str
    pending: list[Invite]


class JoinedCrew(TypedDict):
    providerName: str
    providerId: str
    joinedInviteIds: list[str]


class CoachRef(TypedDict):
    providerId: str
    userId: str


class JoinResult(TypedDict):
    providerName: str
    invitedLessons: int
    invitedEvents: int


class TextInviteResult(TypedDict):
    invited: int
    texted: int
    message: str


class TargetPlayer(TypedDict):
    id: str
    displayName: str
    isChild: bool
    guardianName: str | None


class PrivateTarget(TypedDict):
    available: bool
    reason: Literal["unavailable", "not_offered", "setup_incomplete"] | None
    lengthMinutes: int | None
    priceText: str | None
    place: str | None
    whenText: str | None


class GroupTarget(TypedDict):
    offeringId: str
    title: str
    kind: Literal["semi_private", "group"]
    subtitle: str
    place: str | None
    priceText: str
    whenText: str
    nextSessionId: str
    nextStartsAt: IsoInstant
    eligible: bool


class EventTarget(TypedDict):
    eventId: str
    title: str
    dateText: str
    place: str | None
    priceText: str | None
    whenText: str
    optionId: str | None
    eligible: bool


class InviteTargets(TypedDict):
    player: TargetPlayer
    private: PrivateTarget
    groups: list[GroupTarget]
    events: list[EventTarget]


class InviteResult(TypedDict):
    sent: int
    skipped: list[Failure]


class InviteTarget(TypedDict, total=False):
    offeringId: str | None
    eventId: str | None


class InviteRow(TypedDict):
    already: bool
    blocked: bool
    contactUserId: str
    name: str
    playerId: str


class PersonRow(TypedDict):
    playerName: str
    junior: bool
    photoUrl: str | None
    age: int | None
    contactUserId: str
    contactName: str
    contactUsername: str
    removed: bool
    notes: str | None


class PastSessionRow(TypedDict):
    sessionId: str
    title: str
    startsAt: datetime
    endsAt: datetime
    timezone: str
    came: bool


class ComingLessonRow(TypedDict):
    sessionId: str
    title: str
    startsAt: datetime
    endsAt: datetime
    timezone: str
    status: str


class ComingCampRow(TypedDict):
    eventId: str
    title: str
    status: str
    startDate: str
    endDate: str


class PersonFamilyRow(TypedDict):
    playerId: str
    name: str
    age: int | None
    photoUrl: str | None


class FamilyKid(TypedDict):
    playerId: str
    name: str
    age: int | None
    photoUrl: str | None


class PersonPaid(TypedDict):
    notPaidCents: int
    text: str


class PersonComingRow(TypedDict):
    title: str
    whenText: str
    statusText: str | None
    sessionId: str | None
    eventId: str | None


class PersonComingUp(TypedDict):
    title: str
    rows: list[PersonComingRow]


class PersonHistoryRow(TypedDict):
    sessionId: str
    title: str
    whenText: str
    came: bool
    text: str


class PersonHistory(TypedDict):
    title: str
    rows: list[PersonHistoryRow]


class PersonPage(TypedDict):
    playerId: str
    playerName: str
    junior: bool
    age: int | None
    contactName: str
    contactUsername: str
    removed: bool
    family: list[FamilyKid]
    photoUrl: str | None
    paid: PersonPaid
    rating: str | None
    notes: str | None
    comingUp: PersonComingUp
    history: PersonHistory
    threadTarget: ThreadTarget
    blocked: PairBlockState
    bookFor: ThreadTarget | None
    removeConfirm: str
    progress: Progress | None


class RatingNumbers(TypedDict):
    ntrp: float | None
    utr: float | None


class ClientRow(TypedDict):
    playerId: str
    playerName: str
    junior: bool
    age: int | None
    contactUserId: str
    contactName: str
    contactUsername: str
    area: str | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: str | None
    upcomingLessons: int
    upcomingCamps: int
    upcomingTournaments: int
    roleLabel: PickerRoleLabel
    photoUrl: str | None
    status: Literal["active", "archived"]
    source: str
    notes: str | None
    lastSessionAt: Instant | None
    lastEndedAt: Instant | None
    nextSessionAt: Instant | None
    owedCents: int


class InviteProvider(TypedDict):
    providerId: str
    userId: str


class Level(TypedDict):
    utrSingles: int | None
    utrDoubles: int | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None


type PickerRoleLabel = Literal["Parent", "Coach", "Player", "Student", "Paid hitter"]


class ContextClient(TypedDict):
    playerId: str
    prepaid: Prepaid | None


class ClientContext(TypedDict):
    client: ContextClient | None
