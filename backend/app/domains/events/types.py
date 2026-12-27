from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.accounts.types import FamilyPlayer, Player, Rating
from app.domains.bookings.types_cancel import CoachCancelPreview
from app.domains.bookings.types_move import MoveCard
from app.domains.payments.service.orders import CancelMoney, MoneyBack
from app.domains.payments.service.purposes import PaymentPurpose
from app.domains.payments.types import (
    ClaimState,
    HeldNotice,
    HowToPay,
    MethodChoice,
    OrderStatus,
    OrderSummary,
    OutsideMethod,
    PaidFix,
    PayFor,
    PayHow,
    PaymentStopped,
    PayOption,
    RefundDue,
    RefundSent,
    RefundViews,
    SentClaim,
)
from app.domains.settlement.types import Effects
from app.shared.action_request import ActionRequest
from app.shared.types import CardQuote, PayMethod

type Format = Literal["single_elimination", "round_robin"]


class SetScore(TypedDict):
    a: int
    b: int
    tiebreak: NotRequired[int | None]


class Played(TypedDict):
    a: str
    b: str
    winner: Literal["a", "b"]
    sets: list[SetScore]
    matchTiebreak: MatchTiebreak | None


class Standing(TypedDict):
    key: str
    played: int
    wins: int
    losses: int
    setsWon: int
    setsLost: int
    gamesWon: int
    gamesLost: int
    rank: int


type Need = Literal["creator", "host", "invitee"]


class DayPlanInput(TypedDict):
    eventId: str
    dayId: str
    skills: list[str]
    note: NotRequired[str | None]


class DayPlanResult(TypedDict):
    dayId: str
    plan: str
    planSkills: list[str]
    planNote: str | None


class DrawEntry(TypedDict):
    key: str
    names: list[str]
    ratings: list[list[Rating]]
    tiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None]
    seedRating: float | None
    seed: int | None
    registrationIds: list[str]
    noPhotos: NotRequired[list[bool]]


class DrawView(TypedDict):
    eventId: str
    optionId: str
    divisionLabel: str
    timezone: str
    format: Format
    status: Literal["draft", "published"]
    entries: list[DrawEntry]
    rounds: list[DrawRound]
    standings: list[DrawStanding] | None
    permissions: DrawPermissions


class DrawPermissions(TypedDict):
    canRunDraw: bool
    canScore: bool


class DrawRound(TypedDict):
    round: int
    label: str
    matches: list[DrawMatch]


class DrawStanding(TypedDict):
    entry: DrawEntry
    played: int
    wins: int
    losses: int
    setsWon: int
    setsLost: int
    gamesWon: int
    gamesLost: int
    rank: int


class Division(TypedDict):
    id: str
    eventId: str
    label: str
    format: Literal["singles", "doubles"] | None
    levelSystem: Literal["utr", "ntrp", "wtn"] | None


class MatchRow(TypedDict):
    id: str
    optionId: str
    round: int
    position: int
    a: str | None
    b: str | None
    next: str | None
    slot: Literal["a", "b"] | None
    startsAt: Instant | None
    court: str | None
    status: Literal["pending", "completed", "scheduled"]
    outcome: Literal["default", "completed", "retired", "walkover", "bye"] | None
    sets: list[SetScore] | None
    tb: MatchTiebreak | None
    winner: Literal["a", "b"] | None


type EventKind = Literal["match", "camp"]

type PricingMode = Literal["options", "full", "per_day"]

type EventStatus = Literal["cancelled", "draft", "published", "completed"]

type HostRole = Literal["creator", "cohost"]


@dataclass(frozen=True)
class Blocker:
    reason: str
    message: str


class EventSpan(TypedDict):
    startDate: str
    endDate: str
    firstStartsAt: Instant
    lastEndsAt: Instant
    dayCount: int


class OptionDivision(TypedDict):
    format: str | None
    gender: str | None
    ageMin: float | None
    ageMax: float | None
    level: EventLevelLimit | None


class OptionRow(TypedDict):
    id: str
    label: str
    priceCents: int
    earlyPriceCents: int | None
    earlyUntil: Instant | None
    dates: list[str] | None
    capacity: int | None
    division: OptionDivision | None


@dataclass(frozen=True)
class SeatLoad:
    busiest: int
    groups: dict[str, int | None]


class ConfirmedReg(TypedDict):
    id: str
    bookedByUserId: str
    playerName: str
    photoConsent: bool


class LockedRegistration(TypedDict):
    event: EventRow
    reg: RegistrationRow


class PlacedSignup(TypedDict):
    registrationId: str
    paymentId: str | None
    message: str
    status: Literal["existing", "held", "confirmed", "waitlisted"]


class PlacedSignupOrder(TypedDict):
    orderId: str
    registrationIds: list[str]
    paymentIds: list[str]


class SignupCounts(TypedDict):
    confirmed: int
    held: int
    waitlisted: int
    owedCents: int
    any: bool


class SignupState(TypedDict):
    open: bool
    reason: Literal["cancelled", "not_published", "started", "deadline_passed"] | None


class HostRow(TypedDict):
    hostId: str
    userId: str | None
    userName: str | None
    slug: str | None
    role: HostRole
    status: Literal["invited", "declined", "accepted", "pending_host_approval", "removed"]
    email: str | None
    phone: str | None


class IdRow(TypedDict):
    id: str


type EventSpansById = dict[str, EventSpan]


class RefundBasis(TypedDict):
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    priceCents: int
    paymentStatus: str
    paidCents: int
    paidExternalCents: int
    inHandCents: int
    sentOverCents: NotRequired[int]
    feeLeftCents: int
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    balanceDueCents: int | None
    refundFullDaysBefore: int | None
    refundLatePct: int | None
    keptFeeCents: NotRequired[int]


class ListedRegistration(TypedDict):
    registrationId: str
    offerUntil: Instant | None
    playerId: str | None
    playerName: str
    junior: bool
    birthDate: str | None
    birthYear: int | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None
    photoConsent: bool
    bookerName: str
    optionId: str
    optionLabel: str
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    paymentStatus: str
    priceCents: int
    balanceDueCents: int | None
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: Instant | None
    paidExternalCents: int
    inHandCents: int
    sentOverCents: NotRequired[int]
    refundFullDaysBefore: int | None
    refundLatePct: int | None
    feeLeftCents: int
    keptFeeCents: NotRequired[int]
    refundOpenCents: int
    refundOpenMethod: str | None
    refundSentCents: int
    refundSentMethod: str | None
    refundSentAt: Instant | None
    paidCents: int
    lastRemindedAt: Instant | None
    lastManualAt: Instant | None
    waiverVersion: int | None
    waiverAgreedAt: Instant | None
    waiverName: str | None
    waitlistedAt: Instant | None
    createdAt: Instant
    partnerRegistrationId: str | None
    partnerName: str | None
    lookingForPartner: bool
    seed: int | None
    photoUrl: str | None
    partnerPhotoUrl: str | None
    format: str | None
    drawMade: bool
    cardBackCents: int
    cardFeeBackCents: int
    movedToLabel: str | None
    dayIds: list[str] | None


class AttendanceMark(TypedDict):
    registrationId: str
    dayId: str
    status: Literal["present", "absent"]


class RosterLookups(TypedDict):
    sizes: dict[str, AdmitSize]
    fixes: dict[str, PaidFix]
    freed_texts: dict[str, str | None]
    holds: dict[str, Instant]
    now_ms: int
    checks: dict[str, str]
    day_labels: dict[str, list[str]]
    option_words: dict[str, str]


class RawOptionRow(TypedDict):
    id: str
    label: str
    priceCents: int
    earlyPriceCents: int | None
    earlyUntil: str | None
    capacity: int | None
    dayIds: list[str]
    taken: int
    waiting: int
    format: Literal["singles", "doubles"] | None
    gender: DivisionGender | None
    divAgeMin: float | None
    divAgeMax: float | None
    divLevelSystem: Literal["utr", "ntrp", "wtn"] | None
    divLevelMin: float | None
    divLevelMax: float | None
    divLevelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    divRequireLinked: bool
    entries: int
    unpaired: int
    drawStatus: Literal["none", "draft", "published"] | None


class OptionTerms(TypedDict):
    seatsLeft: int
    full: bool
    currentPriceCents: int
    base: int
    cancelledDays: int
    dayCount: int
    perDayCents: int


class LevelSource(TypedDict):
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    requireLinkedRating: bool


class HostPerms(TypedDict):
    event: EventRow
    isHost: bool
    perms: EventPermissions


class PriceRange(TypedDict):
    min: int | None
    max: int | None


@dataclass
class EventSearch:
    kind: Literal["match", "camp"] | None = None
    area: str | None = None
    query: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    time_from_minutes: int | None = None
    time_to_minutes: int | None = None
    price_range: PriceRange | None = None
    at: datetime | None = None
    instant: datetime | None = None


class CountRow(TypedDict):
    n: int


class OrderOwed(TypedDict):
    cents: int
    players: str
    ids: list[str]
    backCents: NotRequired[int]
    owedCents: NotRequired[int]


class BackSums(TypedDict):
    back: int
    fee_back: int


class DetailLookups(TypedDict):
    span: EventSpan | None
    pending: bool
    refunded: CountRow | None
    owed: int
    pair: DoublesPair | None
    refunds: RefundViews
    paid: CountRow | None
    together: OrderOwed | None
    owed_now: int
    can_pay_balance: bool
    order_id: str | None
    hold: HeldNotice | None
    pay_body: str | None
    future: bool
    waitlist_ids: list[str]
    back: BackSums | None
    refunds_hl: RefundViews


class OwedCandidate(TypedDict):
    registrationId: str
    eventKind: str
    orderId: str | None
    sentAt: Instant | None
    bookedByUserId: str
    playerName: str
    title: str
    timezone: str
    organizer: str
    firstStartsAt: Instant | None
    lastEndsAt: Instant | None
    amountCents: int
    canPayByCard: bool
    payerName: str
    lastRemindedAt: Instant | None
    lastManualAt: Instant | None


class ReminderNotice(TypedDict):
    title: str
    body: str


class LockedOwed(TypedDict):
    reg: RegistrationRow
    event: EventRow
    owed: int


class RemovedOutcome(TypedDict):
    reg: RegistrationRow | None
    refundedCents: int
    message: str
    effects: Effects


class RegistrationCancelOutcome(TypedDict):
    reg: RegistrationRow | None
    summary: str
    refundedCents: int
    effects: Effects
    feeLines: list[DayFeeLine]
    feeCents: int
    outsideBackCents: int
    claimBackCents: int


class CancelRegRow(TypedDict):
    registrationId: str
    playerId: str | None
    playerName: str
    bookedByUserId: str
    cardCents: int
    cardFeeCents: int
    outsideCents: int
    claimCents: int
    billCents: int
    method: str | None
    claimMethod: str | None
    status: str
    orderId: str | None


class DayCancelOutcome(TypedDict):
    notified: int
    refundedCents: int
    owedReducedCents: int
    directRefunds: list[DirectRefund]
    refundsLine: str
    effects: Effects
    rows: list[CancelRegRow]
    invitesClosed: int
    invitesStay: int
    waitlisted: int


class EventCancelOutcome(TypedDict):
    notified: int
    refundedCents: int
    directRefunds: list[DirectRefund]
    refundsLine: str
    effects: Effects
    rows: list[CancelRegRow]
    invitesClosed: int
    invitesStay: int
    waitlisted: int


class SpotGiven(TypedDict):
    expires: Instant | None
    todo: Literal["pay", "sign up"] | None


class RoleGrant(TypedDict):
    event: EventRow
    access: HostAccess


class PermGrant(RoleGrant):
    perms: EventPermissions


class EffectResult(TypedDict):
    result: Any
    effects: Effects


class MoveContext(TypedDict):
    event: EventRow
    reg: RegistrationRow
    started: bool
    player: Player | None
    age_date: str | None
    from_option: EventOptionView | None
    refund_options: RefundOptions | None
    claim: SentClaim | None
    payer: str
    paid_something: bool
    said: str
    freed: set[str]
    group_count: int
    shown: dict[str, int]
    can_refund: bool


class PriorSwitch(TypedDict):
    registrationId: str
    refundedCents: int
    summary: str


class MoveWrite(TypedDict):
    closed: ClosedRefund
    summary: str
    price: int
    kept_method: bool | None
    from_label: str


class MovedRegistration(TypedDict):
    registrationId: str
    refundedCents: int
    summary: str
    effects: Effects


class ClosedRefund(TypedDict):
    refundedCents: int
    baseCents: int
    directBackCents: int
    askBack: str


class DivisionRow(TypedDict):
    id: str
    eventId: str
    label: str
    format: Literal["singles", "doubles"] | None
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    event: EventRow


class DrawViewer(TypedDict):
    isHost: bool
    ownRegistrationIds: list[str]
    canRunDraw: bool
    canScore: bool


class PairRow(TypedDict):
    id: str
    eventId: str
    optionId: str
    playerId: str | None
    playerName: str
    bookedBy: str
    status: str
    partnerId: str | None
    format: str | None
    optionLabel: str
    eventTitle: str
    seed: int | None


class PairLink(TypedDict):
    eventId: str
    optionId: str
    partnerInviteCode: str | None
    partnerRegistrationId: str | None
    status: str


class DoublesPair(PairLink):
    partnerName: str | None
    lookingForPartner: bool


class EntrantRow(TypedDict):
    id: str
    partnerId: str | None
    playerName: str
    junior: bool
    photoConsent: bool
    seed: int | None
    bookedBy: str
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None


class BookerRow(TypedDict):
    userId: str
    whose: str
    you: bool


class EventLevelLimit(TypedDict):
    system: Literal["utr", "ntrp", "wtn"] | None
    min: float | None
    max: float | None
    tiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    requireLinkedRating: bool


class EventRow(TypedDict):
    id: str
    creatorProviderId: str
    creatorUserId: str
    creatorName: str
    creatorSlug: str
    kind: EventKind
    status: EventStatus
    title: str
    description: str | None
    audience: Literal["adults", "juniors", "all"]
    timezone: str
    courtId: str | None
    locationName: str | None
    locationAddress: str | None
    locationNote: str | None
    methods: list[PayMethod]
    takesCards: bool
    capacity: int | None
    ageMin: float | None
    ageMax: float | None
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None
    requireLinkedRating: bool
    signupDeadline: Instant | None
    refundFullDaysBefore: int
    lateRefundPct: int
    listed: bool
    cancelReason: str | None
    publishedAt: Instant | None
    pricingMode: PricingMode
    pricePerDayCents: int | None
    bring: str | None


type EventRowsById = dict[str, EventRow]


class EventDaySlot(TypedDict):
    eventId: str
    dayId: str
    kind: EventKind
    title: str
    startsAt: Instant
    endsAt: Instant
    timezone: str
    status: Literal["cancelled", "scheduled"]
    role: Literal["creator", "cohost", "attendee"]
    seatsTaken: int | None
    locationName: str | None
    plan: str | None
    planSkills: list[str]
    planNote: str | None


type MyEventState = Literal["invited", "waitlisted", "signedUp"]


type MyEventStates = dict[str, MyEventState]


@dataclass
class RegistrationClosing:
    event: EventRow
    reg: RegistrationRow
    by_user_id: str


class RegistrationRow(TypedDict):
    id: str
    eventId: str
    optionId: str
    providerId: str
    playerId: str | None
    playerName: str
    bookedByUserId: str
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    priceCents: int
    paymentStatus: str
    balanceDueCents: int | None
    photoConsent: bool
    dayIds: list[str]
    paidCents: int
    paidExternalCents: int
    inHandCents: int
    sentOverCents: NotRequired[int]
    feeLeftCents: int
    keptFeeCents: NotRequired[int]
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: Instant | None
    refundFullDaysBefore: int | None
    refundLatePct: int | None
    refundFirstDayId: str | None
    perDayCents: int | None
    holdExpiresAt: NotRequired[Instant | None]
    offerExpiresAt: NotRequired[Instant | None]
    waitlistedAt: NotRequired[Instant | None]
    admittedAt: NotRequired[Instant | None]
    waiverId: NotRequired[str | None]
    orderId: NotRequired[str | None]


class RegisterInput(TypedDict):
    eventId: str
    optionId: str
    playerId: str
    photoConsent: bool
    waiver: NotRequired[dict[str, Any] | None]
    partner: NotRequired[dict[str, Any] | None]
    method: NotRequired[Literal["card", "venmo", "zelle", "cash"] | None]


class InviteToOptionInput(TypedDict):
    eventId: str
    optionId: str
    playerId: str


class JoinInvite(TypedDict):
    providerId: str
    inviteId: str


class InviteNames(TypedDict):
    family_user_id: str
    family: str
    coach: str
    kid: str
    is_junior: bool


class SentInvite(TypedDict):
    registrationId: str
    expiresAt: Instant


class HeldInvite(TypedDict):
    inviteId: str
    alreadyInvited: bool


class PhonePlayers(TypedDict):
    self: IdRow | None
    junior: IdRow | None


class AdmitSize(TypedDict):
    option: int | None
    event: int | None
    size: int
    limit: int
    taken: int


class Settled(TypedDict):
    refundedCents: int
    balanceDueCents: int
    outsideBackCents: int


class ClaimBack(TypedDict):
    claim: SentClaim | None
    backCents: int
    rule: Literal["none", "policy"]


class CancelTermsFull(TypedDict):
    outsideBackCents: int
    claimBackCents: int
    refundCents: int
    summary: str
    rule: str
    freeUntil: Instant | None
    lateRefundPct: int


class CancelTerms(TypedDict):
    refundCents: int
    outsideBackCents: int
    summary: str
    rule: str


class RefundFirstDay(TypedDict):
    id: str
    startsAt: Instant


class RefundMade(TypedDict):
    cents: int
    backCents: int


class MoneyState(TypedDict):
    paymentStatus: str
    balance: int


type Refund = Literal["none", "policy", "full"]


class DirectRefund(TypedDict):
    registrationId: str
    playerName: str
    amountCents: int
    method: Literal["venmo", "zelle", "cash"]


class SignupDayCancelOutcome(TypedDict):
    dayId: str
    dayLabel: str
    shareCents: int
    feeKeptCents: int
    refundedCents: int
    priceAfterCents: int
    remainingDays: int
    wholeCancelled: bool
    rule: str
    refundLine: str
    summary: str
    outsideBackCents: int
    claimBackCents: int
    effects: Effects


class MoveTarget(TypedDict):
    optionId: str
    label: str
    dayIds: list[str]
    priceCents: int
    seatsLeft: int
    seatsText: str
    allowed: bool
    reason: Literal["full", "started", "draw_made", "organizer_only", "ineligible", "same_option"] | None
    message: str | None
    refundChoice: bool
    refundOptions: RefundOptions | None
    confirm: str
    full: bool


class RefundOptions(TypedDict):
    full: str
    policy: str | None
    none: str


class AdmitTexts(TypedDict):
    admitLabel: str | None
    admitConfirm: str | None


class RowPaymentFields(TypedDict):
    markPaidLabel: str
    statusLabel: str
    whoText: str
    paymentText: str | None
    freedText: str | None
    paidFix: PaidFix | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    closed: bool
    payMethod: str | None
    paymentStatus: str
    refundOptions: RefundOptions | None
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    priceCents: int
    owedCents: int
    gotItCents: int
    seenCents: int
    markPaidConfirm: str | None
    lastRemindedAt: Instant | None
    remindedText: str | None


class RegistrationActions(TypedDict):
    markPaid: bool
    waive: bool
    remind: bool
    remove: bool
    move: bool
    withdraw: bool
    attendance: bool
    message: bool
    pair: bool
    unpair: bool
    refundSent: bool
    admit: bool


class RegistrationRowView(TypedDict):
    registrationId: str
    playerId: str | None
    playerName: str
    junior: bool
    age: int | None
    ageText: str | None
    ratings: list[Rating]
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None
    noPhotos: bool
    bookerName: str
    optionId: str
    optionLabel: str
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    statusLabel: str
    markPaidLabel: str
    whoText: str
    paymentText: str | None
    freedText: str | None
    paidFix: PaidFix | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: Literal["venmo", "zelle", "cash"] | None
    closed: bool
    payMethod: str | None
    paymentStatus: str
    refundOptions: RefundOptions | None
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    priceCents: int
    owedCents: int
    gotItCents: int
    seenCents: int
    markPaidConfirm: str | None
    lastRemindedAt: Instant | None
    remindedText: str | None
    admitLabel: str | None
    admitConfirm: str | None
    canRemind: bool
    sentClaim: SentClaim | None
    photoConsent: bool
    waiver: SignupWaiver | None
    attendance: dict[str, Literal["present", "absent"]]
    waitlistedAt: Instant | None
    createdAt: Instant
    actions: RegistrationActions
    partnerRegistrationId: str | None
    partnerName: str | None
    lookingForPartner: bool
    seed: int | None
    photoUrl: str | None
    partnerPhotoUrl: str | None
    dayLabels: list[str]


class RosterSpots(TypedDict):
    taken: int
    invited: int
    waitlist: int
    capacity: int | None


class AttendanceRow(TypedDict):
    registrationId: str
    playerName: str
    junior: bool
    noPhotos: bool
    photoUrl: str | None
    status: Literal["present", "absent"] | None


type RegistrationAccess = Literal["host", "owner"]


class PayPart(TypedDict):
    child: str
    day: str
    dayId: str
    amountCents: int
    lateFeeCents: int
    cardFeeCents: int | None


class RegistrationDetail(TypedDict):
    payFor: PayFor
    parts: list[PayPart]
    perDayCents: int | None
    hold: HeldNotice | None
    orderStatus: OrderStatus | None
    registration: RegistrationView
    event: EventView
    hosts: list[PublicHost]
    days: list[EventDayView]
    photoConsent: bool
    access: RegistrationAccess
    pendingPayment: bool
    paymentStopped: PaymentStopped | None
    refundedCents: int
    balanceDueCents: int
    canPayBalance: bool
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    paidCents: int
    payByCard: CardQuote | None
    howToPay: HowToPay | None
    order: OrderSummary | None
    cancelTerms: CancelTermsFull | None
    movedTo: MovedTo | None
    headline: DetailHeadline
    groupLine: str
    groupPlayers: str
    ownLine: str | None
    calendarUrl: str | None
    notice: str | None
    purpose: PaymentPurpose | None
    claimState: ClaimState | None
    partnerLink: str | None
    partnerName: str | None
    lookingForPartner: bool
    playerPhotoUrl: str | None
    partnerPhotoUrl: str | None
    cancelQuote: SignupCancelQuote | None
    waitlistPosition: int | None
    canJoinWaitlist: bool
    waitlistCount: int


class OwedRegistration(TypedDict):
    markPaidLabel: str
    registrationId: str
    eventId: str
    playerName: str
    whoText: str
    markPaidConfirm: str
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    methodText: str | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: Literal["venmo", "zelle", "cash"] | None
    eventTitle: str
    firstDay: str
    amountCents: int
    lastRemindedAt: Instant | None
    remindedText: str | None
    remindersSent: int
    canRemind: bool
    sentClaim: SentClaim | None
    actions: dict[str, Any]


class EventPermissions(TypedDict):
    canViewSignups: bool
    canEditEvent: bool
    canEditWaiver: bool
    canPublish: bool
    canCancel: bool
    canDelete: bool
    canManageHosts: bool
    canManageMoney: bool
    canMove: bool
    canWithdraw: bool
    canAttendance: bool
    canMessage: bool
    canExport: bool
    canRunDraw: bool
    canScore: bool


class HostAccess(TypedDict):
    role: HostRole
    status: Literal["invited", "accepted", "pending_host_approval"]


class EventHostView(TypedDict):
    hostId: str
    userId: str | None
    name: str
    slug: str | None
    role: HostRole
    status: Literal["invited", "declined", "accepted", "pending_host_approval", "removed"]


class CohostInviteDay(TypedDict):
    startsAt: IsoInstant
    endsAt: IsoInstant


class CohostInviter(TypedDict):
    userId: str | None
    name: str
    photoUrl: str | None


class CohostInviteCard(TypedDict):
    hostId: str
    eventId: str
    title: str
    kind: EventKind
    days: list[CohostInviteDay]
    timezone: str
    place: str | None
    inviter: CohostInviter
    invitee: CohostInviter
    powersText: str
    powersShort: str
    state: Literal["open", "waiting", "accepted", "declined", "denied", "withdrawn", "taken_off", "left", "ended", "event_cancelled"]
    canAnswer: bool
    path: str


class EventView(TypedDict):
    id: str
    kind: EventKind
    status: EventStatus
    title: str
    description: str | None
    audience: Literal["adults", "juniors", "all"]
    timezone: str
    courtId: str | None
    locationName: str | None
    locationAddress: str | None
    locationNote: str | None
    methods: list[PayMethod]
    capacity: int | None
    ageMin: float | None
    ageMax: float | None
    level: EventLevelLimit | None
    signupDeadline: Instant | None
    refund: RefundPolicy
    refundSummary: str
    listed: bool
    cancelReason: str | None
    startDate: str | None
    endDate: str | None
    daysLabel: str | None
    pricing: EventPricing
    bring: str | None


class EventDayView(TypedDict):
    id: str
    date: str
    startsAt: Instant
    endsAt: Instant
    status: Literal["cancelled", "scheduled"]
    cancelReason: str | None
    seatsTaken: int
    canCancel: bool
    skills: list[Literal["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]]
    plan: str | None
    planSkills: list[str]
    planNote: str | None
    movedByCoach: bool
    movedFrom: DayMovedFrom | None
    sessionLabel: str | None
    moveRequest: NotRequired[MoveCard | None]


class DayMovedFrom(TypedDict):
    startsAt: Instant
    endsAt: Instant
    place: str | None


type DivisionGender = Literal["boys", "girls", "men", "women", "mixed", "open"]


class DivisionView(TypedDict):
    format: Literal["singles", "doubles"]
    gender: DivisionGender
    ageMin: float | None
    ageMax: float | None
    level: EventLevelLimit | None
    entries: int
    unpaired: int
    drawStatus: Literal["none", "draft", "published"]
    drawLinkLabel: str | None


class EventOptionView(TypedDict):
    id: str
    label: str
    priceCents: int
    earlyPriceCents: int | None
    earlyUntil: str | None
    currentPriceCents: int
    priceText: str
    capacity: int
    groupCapacity: int | None
    dayIds: list[str]
    seatsLeft: int
    waitlistCount: int
    full: bool
    dayCount: int
    perDayCents: int
    daysText: str
    seatsText: str
    summary: str
    line: str
    publicLine: str
    division: DivisionView | None


class LimitSource(TypedDict):
    requireLinkedRating: bool
    ageMin: float | None
    ageMax: float | None
    audience: Literal["adults", "juniors", "all"]
    levelSystem: Literal["utr", "ntrp", "wtn"] | None
    levelMin: float | None
    levelMax: float | None
    levelTiers: list[Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]] | None


type Limits = dict[str, Any]


class EventCard(TypedDict):
    id: str
    kind: EventKind
    status: EventStatus
    title: str
    hosts: list[PublicHost]
    timezone: str
    startDate: str | None
    endDate: str | None
    daysLabel: str | None
    firstStartsAt: Instant | None
    dayCount: int
    locationName: str | None
    audience: Literal["adults", "juniors", "all"]
    ageMin: float | None
    ageMax: float | None
    levels: list[EventLevelLimit]
    methods: list[PayMethod]
    priceFromCents: int
    spotsLeft: int | None
    full: bool
    waitlistOpen: bool
    signupDeadline: Instant | None
    open: bool
    invitedBy: NotRequired[str | None]
    invitedAt: NotRequired[Instant | None]
    powersText: NotRequired[str | None]


class EventDetail(TypedDict):
    event: EventView
    days: list[EventDayView]
    options: list[EventOptionView]
    hosts: list[EventHostView]
    waiver: EventWaiver | None
    myRole: Literal["invited", "creator", "pending_host_approval", "cohost"]
    permissions: EventPermissions
    counts: EventCounts
    shareUrl: str
    priceFromCents: int
    invitedBy: NotRequired[str | None]
    powersText: NotRequired[str | None]
    missing: NotRequired[list[str]]


class PublicHost(TypedDict):
    name: str
    slug: str | None


class EventCounts(TypedDict):
    confirmed: int
    held: int
    waitlisted: int
    owedCents: int
    text: str


class EventPricing(TypedDict):
    mode: PricingMode
    pricePerDayCents: int | None


class RefundPolicy(TypedDict):
    fullRefundDaysBefore: int
    lateRefundPct: int


class Eligibility(TypedDict):
    eligible: bool
    waitlist: bool
    reason: (
        Literal[
            "cancelled",
            "gender",
            "full",
            "sign_in_required",
            "phone_not_verified",
            "not_published",
            "deadline_passed",
            "started",
            "already_registered",
            "audience_adults",
            "audience_juniors",
            "too_young",
            "too_old",
            "level_below",
            "level_above",
            "rating_or_tier_missing",
            "rating_required",
            "tier_required",
            "tier_not_allowed",
            "rating_not_linked",
            "consent_missing",
            "host",
            "draw_made",
        ]
        | None
    )
    message: str | None


class EligibilityOptions(TypedDict):
    age_on_date: str | None
    seats_left: int
    is_open: bool
    already_registered: bool
    what: NotRequired[Literal["camp", "division"] | None]


class RegistrationView(TypedDict):
    id: str
    eventId: str
    optionId: str
    optionLabel: str
    playerId: str | None
    playerName: str
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    priceCents: int
    processingFeeCents: int
    paymentStatus: str
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    waiverVersion: int | None
    photoConsent: bool
    createdAt: Instant


class OwnRegistration(RegistrationView):
    daysText: str | None


class MineRow(RegistrationView):
    lastEndsAt: Instant
    firstStartsAt: Instant | None
    timezone: str


class EventPublic(TypedDict):
    event: EventView
    hosts: list[PublicHost]
    days: list[EventDayView]
    options: list[PublicOption]
    waiver: PublicWaiver | None
    open: bool
    closedReason: str | None
    waitlistOpen: bool
    viewer: ViewerStatus
    family: list[SignupPlayer]
    myRegistrations: list[OwnRegistration]


class PublicOption(EventOptionView):
    payOptions: list[PayOption]


class PublicWaiver(TypedDict):
    id: str
    version: int
    body: str


class ViewerStatus(TypedDict):
    signedIn: bool
    phoneVerified: bool
    isHost: bool
    eligible: bool
    reason: str | None
    message: str | None


class FamilyOption(Eligibility):
    optionId: str
    inviteOpen: bool
    inviteUntil: Instant | None


class SignupPlayer(FamilyPlayer):
    lastPhotoConsent: bool | None
    attend: Literal["signed_up", "pick", "hidden"]
    state: Literal["held", "signed_up", "pick", "not_eligible"]
    attendText: str | None
    path: str | None
    options: list[FamilyOption]


class PartnerInvite(TypedDict):
    optionId: str
    optionLabel: str
    partnerName: str
    valid: bool


class PublicEvent(EventPublic):
    partnerInvite: PartnerInvite | None
    signedOutNote: str | None


class HostedEvent(EventCard):
    role: str
    roleLabel: str
    spotsText: str | None


class HostingList(TypedDict):
    items: list[HostedEvent]
    nextCursor: str | None
    invites: list[EventCard]


class HostingResult(TypedDict):
    events: list[HostedEvent]
    invites: list[EventCard]


class DeletedResult(TypedDict):
    deleted: bool


class RemovedResult(TypedDict):
    removed: bool


class DeclinedResult(TypedDict):
    declined: bool


class LeftResult(TypedDict):
    left: bool


class UpdatedEvent(EventDetail):
    notified: int


class EventWaiver(TypedDict):
    id: str
    version: int
    body: str
    createdAt: Instant


class SavedWaiver(TypedDict):
    waiver: EventWaiver


class CancelledDay(TypedDict):
    notified: int
    refundedCents: int
    owedReducedCents: int
    directRefunds: list[DirectRefund]
    summary: str


class CancelledEvent(TypedDict):
    notified: int
    refundedCents: int
    directRefunds: list[DirectRefund]
    summary: str


class CancelPreview(TypedDict):
    notified: int
    refundedCents: int
    directRefunds: list[DirectRefund]
    summary: str
    question: CoachCancelPreview


class EventInvite(TypedDict):
    registrationId: str
    expiresAt: Instant


class EventPhoneInvite(TypedDict):
    ok: bool
    registrationId: str | None
    inviteId: str | None


class InviteMessage(TypedDict):
    message: str


class RegistrationReminder(TypedDict):
    remindedAt: Instant
    nextAllowedAt: Instant | None


class AudienceChoice(TypedDict):
    value: str
    allowed: bool
    reason: str | None
    message: str | None


class HostCourt(TypedDict):
    id: str
    name: str
    address: str | None


class CampDefaults(TypedDict):
    startDate: str
    endDate: str
    weekdays: list[int]
    startTime: str
    endTime: str


class EventLimits(TypedDict):
    maxCapacity: int
    maxOptions: int
    maxDivisionCapacity: int


class NewEventDefaults(TypedDict):
    canCreate: bool
    reason: str | None
    message: str | None
    audiences: list[AudienceChoice]
    methodChoices: list[MethodChoice]
    lastWaiverBody: str | None
    timezone: str
    timezoneText: str
    camp: CampDefaults
    courts: list[HostCourt]
    defaultCourtId: str | None
    limits: EventLimits


class MatchTiebreak(TypedDict):
    a: int
    b: int


class DrawMatch(TypedDict):
    id: str
    round: int
    roundLabel: str
    position: int
    a: DrawEntry | None
    b: DrawEntry | None
    startsAt: Instant | None
    courtLabel: str | None
    status: Literal["pending", "completed", "scheduled"]
    outcome: Literal["default", "completed", "retired", "walkover", "bye"] | None
    sets: list[SetScore] | None
    matchTiebreak: MatchTiebreak | None
    winner: Literal["a", "b"] | None
    scoreLabel: str | None


class QuotedEvent(TypedDict):
    id: str
    title: str


class QuotedOption(TypedDict):
    id: str
    label: str
    priceCents: int
    dayCount: int
    perDayCents: int


class SignupWaiver(TypedDict):
    version: int
    agreedAt: Instant
    agreedByName: str


class MovedTo(TypedDict):
    registrationId: str
    optionLabel: str


class DetailHeadline(TypedDict):
    title: str
    body: NotRequired[str | None]
    tone: Literal["warning", "success", "muted", "danger"]


class EventQuote(TypedDict):
    event: QuotedEvent
    option: QuotedOption
    playerCount: int
    payOptions: list[PayOption]
    suggestedMethod: PayMethod | None
    payHow: PayHow
    version: str


class PlacedRegistration(TypedDict):
    order: OrderSummary | None
    registration: RegistrationView
    registrations: list[RegistrationView]
    checkoutUrl: str | None
    repriced: RepriceLine | None
    manageUrl: str
    message: str


class NextMatchRef(TypedDict):
    optionId: str
    divisionLabel: str


class NextMatch(NextMatchRef, total=False):
    id: str
    round: int
    roundLabel: str
    position: int
    a: DrawEntry | None
    b: DrawEntry | None
    startsAt: Instant | None
    courtLabel: str | None
    status: Literal["pending", "completed", "scheduled"]
    outcome: Literal["default", "completed", "retired", "walkover", "bye"] | None
    sets: list[SetScore] | None
    matchTiebreak: MatchTiebreak | None
    winner: Literal["a", "b"] | None
    scoreLabel: str | None


class MineRegistration(TypedDict):
    id: str
    eventId: str
    optionId: str
    optionLabel: str
    playerId: str | None
    playerName: str
    status: Literal["held", "invited", "confirmed", "waitlisted", "offered", "cancelled", "expired", "declined", "withdrawn", "late_cancelled"]
    payMethod: PayMethod | None
    priceCents: int
    processingFeeCents: int
    paymentStatus: str
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    waiverVersion: int | None
    photoConsent: bool
    createdAt: Instant
    lastEndsAt: Instant
    event: EventCard
    days: list[EventDayView]
    nextMatch: NextMatch | None
    groupLine: str
    statusText: str
    orderStatus: OrderStatus | None


class CancelledSignup(TypedDict):
    registration: RegistrationView
    summary: str


class SignupDayCancellation(TypedDict):
    dayId: str
    dayLabel: str
    shareCents: int
    feeKeptCents: int
    refundedCents: int
    priceAfterCents: int
    remainingDays: int
    wholeCancelled: bool
    rule: str
    refundLine: str
    summary: str
    cancelQuote: NotRequired[SignupCancelQuote]


class CancelledSignupDay(SignupDayCancellation):
    registration: RegistrationView


class CheckoutLinks(TypedDict):
    checkoutUrl: str | None
    repriced: RepriceLine | None


class RepriceLine(TypedDict):
    wasCents: int
    nowCents: int
    line: str


class RepriceNotice(TypedDict):
    wasCents: int
    nowCents: int


class MovedSignup(TypedDict):
    registration: RegistrationRowView
    refundedCents: int
    summary: str
    message: str


class RemovedSignup(TypedDict):
    registration: RegistrationView
    refundedCents: int
    message: str


class SignupDayRemoveOutcome(TypedDict):
    dayId: str
    dayLabel: str
    shareCents: int
    refundedCents: int
    priceAfterCents: int
    remainingDays: int
    wholeRemoved: bool
    message: str
    back: MoneyBack
    effects: Effects


class RemovedSignupDay(TypedDict):
    registration: RegistrationView
    dayId: str
    dayLabel: str
    shareCents: int
    refundedCents: int
    priceAfterCents: int
    remainingDays: int
    wholeRemoved: bool
    message: str


class TakeoffDayPreview(TypedDict):
    dayId: str
    dayLabel: str
    shareCents: int
    refundedCents: int
    back: MoneyBack


class TakeoffDaysPreview(TypedDict):
    days: list[TakeoffDayPreview]
    version: str


class TakeoffDayResult(TypedDict):
    dayId: str
    dayLabel: str
    shareCents: int
    refundedCents: int
    back: MoneyBack


class TakeoffDaysResult(TypedDict):
    registration: RegistrationView
    results: list[TakeoffDayResult]
    wholeRemoved: bool
    message: str


class DeclineInviteDay(TypedDict):
    dayId: str
    dayLabel: str
    startsAt: Instant


class DeclineInvitePreview(TypedDict):
    registrationId: str
    playerName: str
    eventTitle: str
    days: list[DeclineInviteDay]
    spotsLine: str
    message: str
    version: str


class DeclinedInvite(TypedDict):
    registration: RegistrationView
    message: str


class DayFeeLine(TypedDict):
    dayId: str
    day: str
    shareCents: int
    feeCents: int
    cardFeeCents: int | None
    freeUntil: Instant | None


class SignupCancelPlayer(TypedDict):
    playerId: str
    name: str
    registrationId: str
    money: CancelMoney
    feeLines: list[DayFeeLine]
    days: list[EventDayView]
    isSelf: bool


class SignupCancelQuote(TypedDict):
    version: str
    players: list[SignupCancelPlayer]
    together: CancelMoney | None


class BulkDayCancelResult(TypedDict):
    results: list[CancelledSignupDay]
    togetherRefundedCents: int
    message: str


class BulkSignupCancelResult(TypedDict):
    results: list[CancelledSignup]
    togetherRefundedCents: int
    message: str


class RefundDayEntry(TypedDict):
    dayId: str | None
    dayLabel: str | None
    reason: str | None
    perCamperCents: int | None
    headline: str


class RefundMarkSent(TypedDict):
    title: str
    body: str
    button: str
    command: str
    input: dict[str, Any]
    request: ActionRequest


class RefundRow(TypedDict):
    registrationId: str
    refundId: str | None
    playerName: str
    parentName: str
    photoUrl: str | None
    amountCents: int
    feeCents: int
    way: Literal["card", "venmo", "zelle", "cash", "none"]
    state: Literal["refunded", "to_send", "sent", "nothing"]
    sentAt: Instant | None
    line: str
    owesCents: int
    markSent: RefundMarkSent | None


class RefundSums(TypedDict):
    autoBackCents: int
    toSendCents: int


class EventRefunds(TypedDict):
    eventId: str
    title: str
    wholeCancelled: bool
    headline: str | None
    refundsLine: str | None
    days: list[RefundDayEntry]
    rows: list[RefundRow]
    sums: RefundSums


class SignupQuoteChild(TypedDict):
    playerId: str
    name: str


class SignupQuoteDay(TypedDict):
    dayId: str
    startsAt: Instant
    status: str


class SignupCurrentQuote(TypedDict):
    registrationId: str
    status: str
    version: str
    amountCents: int
    priceCents: int
    fullDaysBefore: int
    latePct: int
    freeUntil: Instant | None
    days: list[SignupQuoteDay]
    children: list[SignupQuoteChild]


class AdmittedSignup(TypedDict):
    message: str


class PaidSignup(RegistrationView):
    message: str


class MarkedPaidSignup(PaidSignup):
    undoLabel: str
    undoUntil: Instant


class RefundMarkedSent(TypedDict):
    sent: bool


class RegistrationMoveTargets(TypedDict):
    targets: list[MoveTarget]


class AttendanceDay(TypedDict):
    day: EventDayView
    rows: list[AttendanceRow]
    timezone: str


class RegistrationSheet(TypedDict):
    filename: str
    csv: str
