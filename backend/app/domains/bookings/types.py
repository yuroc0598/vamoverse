from __future__ import annotations

from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.accounts.types import Player, Rating
from app.domains.payments.types import (
    ClaimState,
    HeldNotice,
    HowToPay,
    OrderRow,
    OrderStatus,
    OrderSummary,
    OutsideMethod,
    PaidFix,
    PayOption,
    RefundDue,
    RefundSent,
    RefundViews,
    SentClaim,
)
from app.domains.progress.types import EditableFocus, FocusView
from app.domains.schedule.types import SessionView
from app.shared.format_lessons import Tier
from app.shared.types import CardQuote, PayMethod

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.availability.schemas import Role as OpenRole
    from app.domains.settlement.types import Effects


class BookingLite(TypedDict):
    id: str
    providerId: str
    playerId: str | None
    playerName: str
    bookedByUserId: str


class MoneyRow(TypedDict):
    playerName: str
    payerName: str
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    paymentStatus: str
    priceCents: int
    status: NotRequired[str]
    sentCents: int | None
    sentMethod: str | None
    sentAt: str | Instant | None
    notReceivedAt: str | Instant | None
    cardLeftCents: NotRequired[int]
    payerId: NotRequired[str]
    cardCents: NotRequired[int]
    cardTiming: NotRequired[Literal["at_booking", "after_session", "day_before"] | None]


type Eligibility = dict[str, Any]

type PaymentStatus = Literal["none", "due", "failed", "paid", "refunded", "disputed", "waived", "charging", "paid_external", "credit"]


class Booking(TypedDict):
    id: str
    sessionId: str
    offeringId: str
    providerId: str
    playerId: str | None
    playerName: str
    bookedByUserId: str
    status: BookingStatus
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    priceCents: int
    processingFeeCents: int
    movedByCoach: NotRequired[bool]
    orderId: NotRequired[str | None]
    feeShareCents: NotRequired[int | None]
    paymentStatus: PaymentStatus
    packagePurchaseId: str | None
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    createdAt: Instant


class Allocation(TypedDict):
    status: BookingStatus
    paymentStatus: PaymentStatus
    packagePurchaseId: str | None
    expiresAt: Instant | None
    checkout: Literal["booking", "card_setup"] | None


class PlaceOrder(TypedDict):
    id: str
    feeShareCents: int
    position: NotRequired[int]


class OrderInput(TypedDict):
    session: SessionView
    players: list[Player]
    bookedByUserId: str
    method: Literal["card", "venmo", "zelle", "cash"] | None
    requestId: str


class PlaceResult(TypedDict):
    booking: Booking
    paymentId: str | None
    message: str


class AddedSession(TypedDict):
    sessionId: str
    status: BookingStatus | Literal["skipped"]
    bookingId: NotRequired[str | None]
    startsAt: NotRequired[IsoInstant]
    priceCents: NotRequired[int]
    reason: NotRequired[str]
    message: NotRequired[str]


class AddPlayersResult(TypedDict):
    added: int
    results: list[AddedSession]
    message: str


class CancelDayResult(TypedDict):
    cancelled: int
    notified: int
    message: str


class CancellationTerms(TypedDict):
    late: bool
    rule: str
    newStatus: Literal["cancelled", "late_cancelled"]
    refundCents: int
    returnCredit: bool
    feeCents: int
    outsideBackCents: int
    claimBackCents: int
    summary: str


class Cancelled(TypedDict):
    booking: Booking
    summary: str
    message: str


class PayMethodChanged(TypedDict):
    booking: Booking
    message: str


class MoveTime(TypedDict):
    sessionId: str
    startsAt: Instant
    dayText: str
    timeText: str
    place: str | None
    priceText: str
    spotsText: str | None


class MoveAskTarget(TypedDict):
    providerId: str


class MoveAskCoach(TypedDict):
    label: str
    target: MoveAskTarget
    draft: str


class MoveTargets(TypedDict):
    allowed: bool
    reason: str | None
    deadlineText: str | None
    times: list[MoveTime]
    askCoach: MoveAskCoach
    cancelTerms: CancellationTerms | None


class MovedBooking(TypedDict):
    booking: Booking
    message: str
    rescheduledFrom: str | None
    rescheduledBy: str | None


class MoveAnswered(TypedDict):
    message: str


class ChangeAccepted(TypedDict):
    bookingId: str
    rev: Instant


class ChangeDeclined(TypedDict):
    bookingId: str
    status: str
    message: str


class InviteAccepted(TypedDict):
    confirmed: int
    checkoutUrl: str | None
    filledUp: int


class FamilyEligibility(TypedDict):
    eligible: bool
    needsApproval: bool
    reason: str | None
    message: str | None


class FamilyMember(TypedDict):
    id: str
    userId: str | None
    guardianUserId: str | None
    displayName: str
    birthDate: str | None
    birthYear: int | None
    gender: str | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: str | None
    upcomingCount: int
    settling: bool
    photoUrl: str | None
    ratings: list[Rating]
    needsRatingOrTier: bool
    eligibility: FamilyEligibility


class MineSessionBooking(TypedDict):
    id: str
    playerId: str
    status: str


class SessionDetails(TypedDict):
    session: SessionWithOptions
    suggestedMethod: PayMethod | None
    family: list[FamilyMember]
    bookings: list[MineSessionBooking]
    credits: int
    isOwner: bool
    bookable: bool
    busyText: str | None
    signedOutNote: str | None
    focus: FocusView | None


class SessionWithOptions(SessionView):
    payOptions: list[PayOption]


class CheckoutLink(TypedDict):
    checkoutUrl: str


class BookingMessage(Booking):
    message: str


class ApprovedBooking(BookingMessage):
    outcome: Literal["confirmed", "waitlisted", "offered"]
    whenText: str
    confirmedLine: str | None


class MarkedPaid(BookingMessage):
    undoLabel: str
    undoUntil: Instant


class Admitted(TypedDict):
    message: str


class RefundMarked(TypedDict):
    sent: bool


class SessionInvite(TypedDict):
    bookingId: str
    status: str
    sessionId: str


class SessionPhoneInvite(TypedDict):
    inviteId: str
    seriesScoped: bool


class CancelledSession(TypedDict):
    cancelled: int
    notified: int
    message: str


class FamilyBooked(TypedDict):
    order: OrderSummary | None
    checkoutBookingIds: list[str]
    booking: Booking
    bookings: list[Booking]
    waitlisted: list[Booking]
    requested: list[Booking]
    message: str
    checkoutUrl: str | None
    manageUrl: str


class BookingHeadline(TypedDict):
    tone: Literal["good", "wait", "bad"]
    title: str
    body: str | None


class TimedPayOption(TypedDict):
    method: PayMethod
    priceCents: int
    processingFeeCents: int
    totalCents: int
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    timingText: NotRequired[str]


class SaveCardOffer(TypedDict):
    allLabel: str
    oneLabel: str


class InvitePicker(TypedDict):
    payOptions: list[TimedPayOption]
    preferredMethod: Literal["card", "venmo", "zelle", "cash"] | None
    payTitle: str
    seriesText: str | None
    saveCard: SaveCardOffer | None


class PayMethodOffer(TypedDict):
    title: str
    options: list[PayOption]


class InviteGroup(TypedDict):
    text: str
    count: int
    actionLabel: str


class PaymentReview(TypedDict):
    status: Literal["pending", "resolved"]
    transferred: bool
    createdAt: Instant
    resolvedAt: Instant | None


class ChangeState(TypedDict):
    rev: str | None
    state: Literal["pending", "accepted", "none"]


class MoveAsk(TypedDict):
    text: str
    okLabel: str
    cantLabel: str


class ConfirmAll(TypedDict):
    count: int
    allLabel: str
    oneLabel: str
    subtotalCents: int
    feeCents: int
    totalCents: int
    method: Literal["card", "venmo", "zelle", "cash"] | None
    even: bool
    unitCents: int | None
    series: list[ConfirmAllSeries]


class ConfirmAllSeries(TypedDict):
    method: PayMethod
    totalCents: int
    feeCents: int
    unitCents: int | None
    even: bool


class SeriesWaiting(TypedDict):
    text: str
    nextBookingId: str
    nextToken: str
    nextLabel: str


class CancelAll(TypedDict):
    label: str
    count: int
    confirm: str


class PlacedOrder(TypedDict):
    orderId: str
    bookings: list[Booking]
    paymentIds: list[str]
    message: str


class OwedBooking(TypedDict):
    bookingId: str
    sessionId: str
    acceptedMethods: list[PayMethod]
    providerId: str
    bookedByUserId: str
    playerName: str
    payerName: str | None
    sessionTitle: str
    sessionKind: Literal["private", "semi_private", "group", "hitting"]
    startsAt: Instant
    endsAt: Instant
    timezone: str
    providerName: str
    amountCents: int
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    cardTiming: str | None
    cancelWindowHours: float
    paymentStatus: str
    status: str
    playerOwes: bool
    canPayByCard: bool
    lastRemindedAt: Instant | None
    remindersSent: int
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: Instant | None


type BookingAccess = Literal["provider", "owner"]


class BookingDetail(TypedDict):
    booking: Booking
    orderStatus: OrderStatus | None
    hold: HeldNotice | None
    moveAsk: MoveAsk | None
    change: ChangeState
    paymentReview: PaymentReview | None
    rescheduledFrom: str | None
    rescheduledBy: Literal["family", "coach"] | None
    session: SessionView
    playerName: str
    pendingPayment: bool
    prepaidLessonsLeft: int
    refundedCents: int
    cancelTerms: CancellationTerms | None
    access: BookingAccess
    headline: BookingHeadline
    confirmationTitle: str | None
    balanceDueCents: int
    canPayBalance: bool
    payByCard: CardQuote | None
    howToPay: HowToPay | None
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    paidCents: int
    paidFeeCents: int
    confirmAll: ConfirmAll | None
    invite: InvitePicker | None
    summaryText: str | None
    seriesWaiting: SeriesWaiting | None
    priceText: str | None
    coachPhoto: str | None
    shareText: str | None
    suggestedMethod: Literal["card", "venmo", "zelle", "cash"] | None
    cancelConfirm: str | None
    cancelLabel: str | None
    cancelAll: CancelAll | None
    calendarUrl: str | None
    claimState: ClaimState | None
    changeMethod: PayMethodOffer | None
    order: OrderSummary | None
    focus: FocusView | None
    tags: EditableFocus | None


class MyBooking(TypedDict):
    session: SessionView
    priceText: str | None
    inviteGroup: InviteGroup | None
    orderStatus: OrderStatus | None
    canShowPayerCardStatus: bool
    id: str
    sessionId: str
    offeringId: str
    providerId: str
    playerId: str | None
    playerName: str
    bookedByUserId: str
    status: BookingStatus
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    priceCents: int
    processingFeeCents: int
    movedByCoach: NotRequired[bool]
    orderId: NotRequired[str | None]
    feeShareCents: NotRequired[int | None]
    paymentStatus: PaymentStatus
    packagePurchaseId: str | None
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    createdAt: Instant


type BookingStatus = Literal[
    "held", "invited", "requested", "confirmed", "waitlisted", "offered", "cancelled", "late_cancelled", "no_show", "attended", "expired", "declined"
]


class MovingIn(TypedDict):
    names: list[str]
    text: str | None


class RosterActions(TypedDict):
    markPaid: bool
    admit: bool
    waive: bool
    remind: bool
    remove: bool
    approve: bool
    decline: bool
    attendance: bool
    refundSent: bool


class RosterRow(TypedDict):
    bookingId: str
    playerId: str | None
    playerName: str
    junior: bool
    contactName: str
    guardianName: str | None
    photoUrl: str | None
    status: BookingStatus
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    paymentStatus: PaymentStatus
    priceCents: int
    waitlistedAt: Instant | None
    tier: Tier | None
    owed: bool
    playerOwes: bool
    owedAmount: int
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: Instant | None
    lastRemindedAt: Instant | None
    refundOpenCents: int
    refundOpenMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentCents: int
    refundSentMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentAt: Instant | None
    cardBackCents: int
    cardFeeBackCents: int
    cardLeftCents: int
    movedAt: Instant | None
    moveAnsweredAt: Instant | None
    moveDeclinedAt: Instant | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None


class RosterEntry(TypedDict):
    bookingId: str
    playerId: str | None
    playerName: str
    junior: bool
    contactName: str
    guardianName: str | None
    photoUrl: str | None
    status: BookingStatus
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    paymentStatus: PaymentStatus
    priceCents: int
    waitlistedAt: Instant | None
    tier: Tier | None
    lastRemindedAt: Instant | None
    ratings: list[Rating]
    owedCents: int
    remindedText: str | None
    canRemind: bool
    sentClaim: SentClaim | None
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    admitLabel: str | None
    admitConfirm: str | None
    markPaidConfirm: str | None
    paymentText: str | None
    markPaidLabel: str
    whoText: str
    noShowConfirm: str | None
    removeConfirm: str | None
    paidFix: PaidFix | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    change: Literal["pending", "accepted", "declined"] | None
    actions: RosterActions


class OrderOwed(TypedDict):
    cents: int
    players: str


class OrCard(TypedDict):
    plainCents: int
    how: str


class BookingBalance(TypedDict):
    owedNow: OwedBooking | None
    leftCents: int
    cardCents: int
    cardFee: int
    cardDueCents: int | None
    orCard: OrCard | None


class RescheduledInfo(TypedDict):
    rescheduledFrom: str | None
    rescheduledBy: Literal["family", "coach"] | None


class SeriesBooked(TypedDict):
    summaryText: str | None
    seriesWaiting: SeriesWaiting | None


class SeriesCancels(TypedDict):
    cancelLabel: str | None
    cancelAll: CancelAll | None


class SeriesTexts(TypedDict):
    invite: InvitePicker | None
    confirmAll: ConfirmAll | None
    booked: SeriesBooked
    cancels: SeriesCancels
    closedTogether: str | None


class ClaimTexts(TypedDict):
    claimText: str | None
    waitText: str | None
    requestText: str | None


class RefundSums(TypedDict):
    n: int


class PaidSums(TypedDict):
    n: int
    fee: int


class BookingCard(TypedDict):
    cardCents: int
    cardFeeCents: int


class FamilyFit(TypedDict):
    player: Player
    status: Literal["ok", "booked", "ineligible", "needsOk", "full"]
    reason: str | None


class FamilyAsk(TypedDict):
    text: str
    label: str
    playerIds: list[str | None]
    waitlistPlayerIds: list[str | None]
    requestPlayerIds: list[str | None]


class QuotePlayer(TypedDict):
    playerId: str | None
    name: str
    status: str
    reason: str | None
    lessons: int


class QuoteAsk(TypedDict):
    players: list[QuotePlayer]
    ask: FamilyAsk | None
    notes: list[str]
    lessons: int
    repeatText: str | None
    pricesByPlayer: dict[str, list[int]]


@dataclass
class FamilyBooking:
    session_id: str
    players: list[Player]
    waitlist: list[Player]
    request: list[Player]
    method: PayMethod | None
    request_id: str
    until_date: str | None
    can_see: Callable[[Db, SessionView], Coroutine[Any, Any, None]]


@dataclass
class HeadlineAsk:
    player_is_booker: bool | None
    claim_text: str | None
    wait_text: str | None
    request_text: str | None
    card_due_cents: int | None
    or_card: OrCard | None
    failed_at: datetime | None
    owed_cents: int | None


@dataclass
class SeatAsk:
    session: SessionView
    player: Player
    booked_by_user_id: str
    by_provider: bool | None = None
    method: PayMethod | None = None
    order: PlaceOrder | None = None
    quiet: bool | None = None


@dataclass
class FamilySeats:
    session: SessionView
    book: list[Player]
    waitlist: list[Player]
    request: list[Player]
    booked_by_user_id: str
    method: PayMethod | None


class PlacedFamily(TypedDict):
    booked: list[Booking]
    waitlisted: list[Booking]
    requested: list[Booking]
    orderIds: list[str]
    paymentIds: list[str]


class AttendanceMarked(TypedDict):
    booking: Booking
    effects: Effects


class LockedBooking(TypedDict):
    session: SessionView
    booking: Booking


class CancelledBooking(TypedDict):
    booking: Booking
    terms: CancellationTerms
    effects: Effects


class SeriesCancelledEntry(TypedDict):
    booking: Booking
    before: Booking
    session: SessionView
    terms: CancellationTerms
    cardBack: int


class SeriesCancelled(TypedDict):
    booking: Booking
    effects: Effects
    summary: str


class SessionCancelled(TypedDict):
    notified: int
    effects: Effects


class SpanText(TypedDict):
    days: str
    range: str


class PartiesInfo(TypedDict):
    familyUserId: str
    familyName: str
    kid: str
    isJunior: bool


SlotClaims = TypedDict("SlotClaims", {"p": str, "r": "OpenRole", "s": str, "e": str, "m": int, "$": int, "c": NotRequired[str | None]})


class SeriesSession(TypedDict):
    id: str
    startsAt: Instant
    priceCents: int


class ConfirmTotals(TypedDict):
    subtotalCents: int
    feeCents: int
    totalCents: int
    even: bool
    unitCents: int | None


class InviteLabels(TypedDict):
    all: str
    one: str


class InviteTexts(TypedDict):
    invite: InvitePicker
    confirmAll: ConfirmAll | None


class BookedTexts(TypedDict):
    summaryText: str | None
    headerText: str | None
    seriesWaiting: SeriesWaiting | None


class CancelShare(TypedDict):
    dates: list[datetime | str]
    cents: int


class MoneyLine(TypedDict):
    line: str
    kind: str
    outside: int
    name: str


class GroupedMoneyRow(MoneyRow):
    startsAt: str | Instant
    timezone: str


class CancelOutcome(TypedDict):
    result: Cancelled
    effects: Effects


class RemindNow(TypedDict):
    remindedAt: datetime
    nextAllowedAt: datetime


class GivenSpot(TypedDict):
    candidate: Booking
    allocation: Allocation


class DayBeforeNames(TypedDict):
    self: bool
    payer: str
    date: str


class SettleTerms(TypedDict):
    refundCents: int
    returnCredit: bool
    feeCents: int


class SettleResult(TypedDict):
    effects: Effects
    paymentStatus: PaymentStatus


class NoticeTexts(TypedDict):
    title: str
    body: str


class ConfirmedLeft(TypedDict):
    n: int
    payer: str


class DeclineInvite(TypedDict):
    booking: Booking
    pages: list[str]


class RepeatCardBooking(TypedDict):
    id: str
    sessionId: str
    status: str
    startsAt: Instant
    priceCents: int


class RepeatCardCheckout(TypedDict):
    id: str
    bookingId: str


class OwingEntry(TypedDict):
    b: Booking
    owed: OwedBooking


class LockedOrder(TypedDict):
    order: OrderRow
    bookings: list[Booking]


class BusySpan(TypedDict):
    start: int
    end: int


class Payable(TypedDict):
    priceCents: int
    methods: list[PayMethod]
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    takesCards: bool


class PayableKwargs(TypedDict):
    price_cents: int
    methods: list[PayMethod]
    card_timing: Literal["at_booking", "after_session", "day_before"] | None
    takes_cards: bool


class FilledUp(TypedDict):
    position: int


class AcceptInvite(TypedDict):
    booking: Booking
    needsPayment: bool
    session: SessionView
    effects: Effects
    filledUp: FilledUp | None


class FilledInvite(TypedDict):
    id: str
    position: int


class DeclineChangeOutcome(TypedDict):
    result: ChangeDeclined
    effects: Effects


class BookingExtras(TypedDict):
    prepaidLeft: int
    refunds: RefundViews
    hold: HeldNotice | None
    changeMethod: PayMethodOffer | None


class BookingPayFields(TypedDict):
    canPayBalance: bool
    payByCard: CardQuote | None
    howToPay: HowToPay | None
    paidCents: int
    paidFeeCents: int
    refundedCents: int


class BookingStateFields(TypedDict):
    moveAsk: MoveAsk | None
    change: ChangeState
    paymentReview: PaymentReview | None
    rescheduledFrom: str | None
    rescheduledBy: Literal["family", "coach"] | None
    cancelTerms: CancellationTerms | None
    shareText: str | None
    claimState: ClaimState | None
    calendarUrl: str | None
    cancelConfirm: str | None


class CancelSessionOutcome(TypedDict):
    result: CancelledSession
    effects: Effects


class PendingScope(TypedDict):
    bookingIds: list[str]
    orderId: str | None


class EveryoneCame(TypedDict):
    marked: int
    effects: Effects


class ConfirmationCtx(TypedDict):
    booking: Booking
    session: SessionView
    access: str
    headline: BookingHeadline
    grouped: bool
    claimOpen: bool


class ChangeBookingMethod(TypedDict):
    booking: Booking | None
    pages: list[str]


class CalendarEntry(TypedDict):
    session: SessionView
    uid: str
    url: str


class MovingEntry(TypedDict):
    id: str
    name: str


class KindGroup(TypedDict):
    rows: list[GroupedMoneyRow]
    lines: list[MoneyLine]


class OfferingSpec(TypedDict):
    kind: str
    title: str
    capacity: int
    priceCents: int
    methods: list[str]
    acceptsCredits: bool
    audience: str
    visibility: str
    courtId: str
    startDate: str
    startTime: str
    durationMinutes: int
    slotsPerDay: int


class SetAttendanceOutcome(TypedDict):
    result: Booking
    effects: Effects
