from __future__ import annotations

from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.accounts.types import Player, Rating
from app.domains.bookings.types_cancel import CancelPreviewFamily as CancelPreviewFamily
from app.domains.bookings.types_cancel import CancelPreviewLine as CancelPreviewLine
from app.domains.bookings.types_cancel import CancelPreviewReported as CancelPreviewReported
from app.domains.bookings.types_cancel import CancelPreviewSession as CancelPreviewSession
from app.domains.bookings.types_cancel import CancelPreviewTold as CancelPreviewTold
from app.domains.bookings.types_cancel import CancelReasonKey as CancelReasonKey
from app.domains.bookings.types_cancel import CoachCancelPreview as CoachCancelPreview
from app.domains.bookings.types_move import MoveAnswerState as MoveAnswerState
from app.domains.bookings.types_move import MoveAppliedBy as MoveAppliedBy
from app.domains.bookings.types_move import MoveAskedBy as MoveAskedBy
from app.domains.bookings.types_move import MoveBookingState as MoveBookingState
from app.domains.bookings.types_move import MoveCard as MoveCard
from app.domains.bookings.types_move import MoveChangeKind as MoveChangeKind
from app.domains.bookings.types_move import MoveChangeState as MoveChangeState
from app.domains.bookings.types_move import MoveClash as MoveClash
from app.domains.bookings.types_move import MoveCoachAnswer as MoveCoachAnswer
from app.domains.bookings.types_move import MoveCounts as MoveCounts
from app.domains.bookings.types_move import MoveDate as MoveDate
from app.domains.bookings.types_move import MoveDateBooking as MoveDateBooking
from app.domains.bookings.types_move import MoveDateChange as MoveDateChange
from app.domains.bookings.types_move import MoveDateKind as MoveDateKind
from app.domains.bookings.types_move import MoveDateState as MoveDateState
from app.domains.bookings.types_move import MoveEndedBy as MoveEndedBy
from app.domains.bookings.types_move import MoveEndpoint as MoveEndpoint
from app.domains.bookings.types_move import MoveEndReason as MoveEndReason
from app.domains.bookings.types_move import MoveFamily as MoveFamily
from app.domains.bookings.types_move import MoveIfAccepts as MoveIfAccepts
from app.domains.bookings.types_move import MoveIfDeclined as MoveIfDeclined
from app.domains.bookings.types_move import MoveIfMoves as MoveIfMoves
from app.domains.bookings.types_move import MovePlayer as MovePlayer
from app.domains.bookings.types_move import MoveReason as MoveReason
from app.domains.bookings.types_move import MoveReasonKey as MoveReasonKey
from app.domains.find.types import InvitedPlayer
from app.domains.payments.service.orders import CancelMoney as CancelMoney
from app.domains.payments.service.orders import MoneyBack
from app.domains.payments.types import (
    ClaimState,
    HeldNotice,
    HowToPay,
    OrderRow,
    OrderStatus,
    OrderSummary,
    OutsideMethod,
    PaidFix,
    PayFor,
    PaymentStopped,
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
    from app.domains.payments.types import PayOption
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
    position: NotRequired[int | None]
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    createdAt: Instant
    cancelReasonKey: str | None
    cancelNote: str | None
    cancelledAt: Instant | None
    cancelledByUserId: str | None
    cancelReportedCents: int | None
    cancelReportedMethod: Literal["venmo", "zelle"] | None
    ruleCancelWindowHours: NotRequired[int | None]
    ruleLateCancelFeePct: NotRequired[int | None]
    ruleNoShowFeePct: NotRequired[int | None]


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
    weekly: NotRequired[bool]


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
    cardCents: int
    coachCents: int


class CancellationTerms(TypedDict):
    late: bool
    started: bool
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
    ref: str
    startsAt: Instant
    dayText: str
    timeText: str
    place: str | None
    priceText: str
    spotsText: str | None
    freeCancelUntil: Instant
    chargeAt: Instant | None
    chargedAtOnce: bool


class MoveAskTarget(TypedDict):
    providerId: str


class MoveAskCoach(TypedDict):
    label: str
    target: MoveAskTarget
    draft: str


class MoveTargetsCurrent(TypedDict):
    freeCancelUntil: Instant
    chargeAt: Instant | None


class MovePlace(TypedDict):
    courtId: str
    name: str


class MoveTargets(TypedDict):
    allowed: bool
    reason: str | None
    reasonCode: str | None
    deadlineText: str | None
    version: str
    current: MoveTargetsCurrent
    places: list[MovePlace]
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
    pendingPayment: bool


class SessionDetails(TypedDict):
    session: SessionWithOptions
    suggestedMethod: PayMethod | None
    family: list[FamilyMember]
    bookings: list[MineSessionBooking]
    credits: int
    isOwner: bool
    bookable: bool
    invited: bool
    invitedPlayers: list[InvitedPlayer]
    busyText: str | None
    signedOutNote: str | None
    focus: FocusView | None
    howToPay: HowToPay | None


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
    cardCents: int
    coachCents: int


class PendingMoveAsk(TypedDict):
    changeId: str


class BookedSession(TypedDict):
    id: str
    startsAt: Instant
    endsAt: Instant
    timezone: str
    priceCents: int


class ReportedClaim(TypedDict):
    totalCents: int
    method: str


class FamilyBooked(TypedDict):
    reported: ReportedClaim | None
    pendingMoveAsk: PendingMoveAsk | None
    order: OrderSummary | None
    checkoutBookingIds: list[str]
    booking: Booking
    bookings: list[Booking]
    sessions: list[BookedSession]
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


class CancelAllPlayer(TypedDict):
    playerIds: list[str]
    label: str
    confirm: str


class CancelAll(TypedDict):
    label: str
    count: int
    confirm: str
    perPlayer: list[CancelAllPlayer]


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
    plannedAt: Instant | None
    cardSaved: bool
    lastRemindedAt: Instant | None
    lastManualAt: Instant | None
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
    moveRequest: MoveCard | None
    change: ChangeState
    paymentReview: PaymentReview | None
    rescheduledFrom: str | None
    rescheduledBy: Literal["family", "coach"] | None
    session: SessionView
    playerName: str
    pendingPayment: bool
    paymentStopped: PaymentStopped | None
    prepaidLessonsLeft: int
    refundedCents: int
    cancelTerms: CancellationTerms | None
    access: BookingAccess
    headline: BookingHeadline
    confirmationTitle: str | None
    balanceDueCents: int
    payFor: PayFor
    canPayBalance: bool
    payByCard: CardQuote | None
    plannedCharge: PlannedCharge | None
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
    cancelQuote: CancelQuote | None
    waitPlace: WaitPlace | None
    joinCard: JoinCard | None
    cancelled: CancelledInfo | None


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
    position: int | None
    holdExpiresAt: Instant | None
    offerExpiresAt: Instant | None
    waitlistedAt: Instant | None
    createdAt: Instant
    ruleCancelWindowHours: NotRequired[int | None]
    ruleLateCancelFeePct: NotRequired[int | None]
    ruleNoShowFeePct: NotRequired[int | None]


type BookingStatus = Literal[
    "held",
    "invited",
    "requested",
    "confirmed",
    "waitlisted",
    "offered",
    "cancelled",
    "late_cancelled",
    "no_show",
    "attended",
    "expired",
    "declined",
    "withdrawn",
    "superseded",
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
    bookedByUserId: str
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
    lastManualAt: Instant | None
    offerExpiresAt: Instant | None
    refundOpenCents: int
    refundOpenMethod: Literal["venmo", "zelle", "cash"] | None
    ruleNoShowFeePct: int
    ruleCancelWindowHours: int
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
    cancelReasonKey: str | None
    cancelNote: str | None
    feeShareCents: int | None
    orderId: str | None
    packagePurchaseId: str | None
    claimCents: int | None
    claimBackCents: int | None
    billDueCount: int
    cancelBillDropCents: int | None
    ruleLateCancelFeePct: int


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
    gotItCents: int
    seenCents: int
    remindedText: str | None
    canRemind: bool
    sentClaim: SentClaim | None
    refundDirect: RefundDue | None
    refundSent: RefundSent | None
    admitLabel: str | None
    admitTitle: str | None
    admitConfirm: str | None
    markPaidConfirm: str | None
    remindConfirm: str | None
    paymentText: str | None
    markPaidLabel: str
    whoText: str
    cancelReasonKey: str | None
    cancelNote: str | None
    noShowConfirm: str | None
    removeConfirm: str | None
    removeTitle: str | None
    paidFix: PaidFix | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    change: Literal["pending", "accepted", "declined"] | None
    actions: RosterActions
    state: Literal["booked", "waiting", "offered", "invited"] | None
    position: int | None
    heldUntil: Instant | None
    paid: Literal["paid", "reported", "not_paid"] | None
    admitPreview: AdmitPreview | None
    version: str
    allowed: list[Literal["admit", "remove", "remind", "mark_paid"]]
    cancelMoneyText: str | None


class OrderOwed(TypedDict):
    cents: int
    players: str
    ids: list[str]
    names: list[str]
    dates: list[Instant]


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
    status: Literal["ok", "booked", "invited", "ineligible", "needsOk", "full"]
    reason: str | None


class FamilyAsk(TypedDict):
    text: str
    label: str
    playerIds: list[str | None]
    waitlistPlayerIds: list[str | None]
    requestPlayerIds: list[str | None]


class QuotePlayerDate(TypedDict):
    sessionId: str | None
    startsAt: str | None
    status: str
    priceCents: int
    bookingId: str | None
    feeCents: NotRequired[int]
    chargeAt: NotRequired[str | None]
    cardTiming: NotRequired[str]


class QuotePlayer(TypedDict):
    playerId: str | None
    name: str
    status: str
    reason: str | None
    lessons: int
    dates: list[QuotePlayerDate]


class QuoteOnceInLine(TypedDict):
    label: str
    amountText: str


class QuoteOnceIn(TypedDict):
    playerIds: list[str | None]
    lines: list[QuoteOnceInLine]
    totalCents: int
    totalText: str


class QuoteAsk(TypedDict):
    players: list[QuotePlayer]
    ask: FamilyAsk | None
    notes: list[str]
    lessons: int
    repeatText: str | None
    pricesByPlayer: dict[str, list[int]]
    onceIn: QuoteOnceIn | None
    repeatVersion: str | None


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
    version: str | None = None
    supersedes_request_id: str | None = None
    repeat_version: str | None = None
    use_credit: bool = False
    sent: bool | None = None
    seen_total_cents: int | None = None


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
    cancel_back: CancelBack | None = None
    saves_card: bool | None = None


class CancelBack(TypedDict):
    backPrice: int
    backFee: int
    paidPrice: int
    paidFee: int
    directPaid: int
    directBack: int
    directMethod: str | None
    prepaidLeft: int | None


@dataclass
class SeatAsk:
    session: SessionView
    player: Player
    booked_by_user_id: str
    by_provider: bool | None = None
    method: PayMethod | None = None
    order: PlaceOrder | None = None
    quiet: bool | None = None
    version: str | None = None
    supersedes_request_id: str | None = None
    waitlist_only: bool | None = None
    weekly: bool = False
    allow_overlap: bool = False


@dataclass
class FamilySeats:
    session: SessionView
    book: list[Player]
    waitlist: list[Player]
    request: list[Player]
    booked_by_user_id: str
    method: PayMethod | None
    version: str | None = None
    supersedes_request_id: str | None = None
    use_credit: bool = False
    weekly: bool = False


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
    claim: SentClaim | None


class SeriesCancelled(TypedDict):
    booking: Booking
    effects: Effects
    summary: str


class SessionCancelled(TypedDict):
    notified: int
    effects: Effects


class SessionCancelWhy(TypedDict):
    reasonKey: str | None
    note: str | None
    require: NotRequired[bool]


class PairClosedCounts(TypedDict):
    bookings: int
    registrations: int
    lessonRequests: int


class PairClosed(TypedDict):
    effects: Effects
    pages: list[str]
    closed: PairClosedCounts


class ChildRequestsClosedCounts(TypedDict):
    bookings: int
    lessonRequests: int


class ChildRequestsClosed(TypedDict):
    pages: list[str]
    closed: ChildRequestsClosedCounts
    bookingIds: list[str]
    lessonRequestIds: list[str]


class CancelQuotePlayer(TypedDict):
    playerId: str
    name: str
    bookingId: str
    isSelf: bool
    money: CancelMoney


class CancelQuote(TypedDict):
    version: str
    players: list[CancelQuotePlayer]
    together: CancelMoney | None


class CancelledInfo(TypedDict):
    at: Instant | None
    by: Literal["coach", "family"] | None
    reasonKey: str | None
    note: str | None
    lateFeeCents: int
    reportedCents: int | None
    reportedMethod: Literal["venmo", "zelle"] | None
    paidPriceCents: int | None
    paidCardFeeCents: int | None
    droppedChargeAt: Instant | None
    back: MoneyBack


class RemovePreviewRefund(TypedDict):
    way: str
    method: str | None
    priceCents: int
    cardFeeCents: int
    totalCents: int


class RemovePreview(TypedDict):
    version: str
    reasonNeeded: bool
    playerName: str
    sessionTitle: str
    startsAt: Instant
    refund: RemovePreviewRefund
    offeredName: str | None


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
    nextAllowedAt: datetime | None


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


class PlannedCharge(TypedDict):
    amountCents: int
    processingFeeCents: int
    totalCents: int
    chargeAt: Instant


class BookingPayFields(TypedDict):
    payFor: PayFor
    canPayBalance: bool
    payByCard: CardQuote | None
    plannedCharge: PlannedCharge | None
    howToPay: HowToPay | None
    paidCents: int
    paidFeeCents: int
    refundedCents: int


class BookingStateFields(TypedDict):
    moveAsk: MoveAsk | None
    moveRequest: MoveCard | None
    change: ChangeState
    paymentReview: PaymentReview | None
    rescheduledFrom: str | None
    rescheduledBy: Literal["family", "coach"] | None
    cancelTerms: CancellationTerms | None
    shareText: str | None
    claimState: ClaimState | None
    calendarUrl: str | None
    cancelConfirm: str | None
    waitPlace: WaitPlace | None
    joinCard: JoinCard | None
    cancelled: CancelledInfo | None


class CancelSessionOutcome(TypedDict):
    result: CancelledSession
    effects: Effects


class PendingScope(TypedDict):
    bookingIds: list[str]
    orderId: str | None


class EveryoneCame(TypedDict):
    marked: int
    saved: int
    version: str
    players: list[SavedPlayer]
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
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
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


class RequestExtra(TypedDict):
    seenStartsAt: Instant | None
    seenPlace: str | None
    seenPriceCents: int | None
    seenCancelWindowHours: int | None
    requestSupersedesId: str | None
    requestEndReason: str | None


class CardPlayer(TypedDict):
    playerId: str | None
    name: str
    photoUrl: str | None


class WaitPlace(TypedDict):
    bookingId: str
    version: str
    sessionId: str
    title: str
    startsAt: Instant
    endsAt: Instant
    place: str | None
    player: CardPlayer
    state: Literal["waiting", "offered", "ended"]
    endReason: Literal["expired", "left", "removed", "started", "cancelled", "taken_back", "declined", "asked_again"] | None
    supersededBy: str | None
    position: int | None
    waitingCount: int
    offerExpiresAt: Instant | None
    priceCents: int
    payOptions: list[PayOption] | None
    allowed: list[Literal["take", "give_up", "leave"]]
    freeCancelUntil: Instant | None
    lateCancelCents: int
    cancelState: Literal["free_until", "too_late", "no_fee"]
    cancelWindowHours: int
    prepaidLeft: int


class JoinChange(TypedDict):
    field: Literal["price", "time", "place", "terms"]
    old: Any
    new: Any


class JoinSeen(TypedDict):
    startsAt: Instant | None
    place: str | None
    priceCents: int | None
    cancelWindowHours: int | None


class JoinKlass(TypedDict):
    sessionId: str
    title: str
    startsAt: Instant
    endsAt: Instant
    place: str | None
    priceCents: int
    spotsLeft: int
    capacity: int
    booked: int
    offeredHeld: int


class JoinCardPlayer(TypedDict):
    playerId: str | None
    name: str
    level: str | None
    levelNote: str | None
    photoUrl: str | None
    payerName: NotRequired[str]
    payerIsOther: NotRequired[bool]
    askerName: NotRequired[str]
    askerPhotoUrl: NotRequired[str | None]


class JoinCard(TypedDict):
    requestId: str
    version: str
    requestedAt: Instant
    state: Literal["open", "accepted", "waitlisted", "declined", "withdrawn", "ended", "superseded"]
    endReason: Literal["changed", "started", "cancelled", "blocked", "invite_sent", "taken_back", "removed", "expired"] | None
    supersededBy: str | None
    player: JoinCardPlayer
    coachName: str
    providerId: str
    klass: JoinKlass
    position: int | None
    waitingCount: int
    seen: JoinSeen
    changed: list[JoinChange] | None
    changedNote: str | None
    acceptAllowed: bool
    verified: bool
    overLimitWouldMake: int | None
    allowed: list[str]
    levelNeeds: str | None


class JoinQuote(TypedDict):
    version: str
    sessionId: str
    startsAt: Instant
    endsAt: Instant
    place: str | None
    priceCents: int
    spotsLeft: int
    capacity: int
    levelNote: str | None
    owesIfAcceptedCents: int
    freeCancelUntil: Instant | None
    lateCancelCents: int
    cancelState: Literal["free_until", "too_late", "no_fee"]
    cancelWindowHours: int
    terms: QuoteTerms


class QuoteTerms(TypedDict):
    cancelWindowHours: int
    lateCancelFeePct: int
    chargeAt: Instant | None
    sentences: dict[str, str]


class AdmitPreview(TypedDict):
    wouldMake: int
    priceCents: int


class LessonInviteRef(TypedDict):
    bookingId: str
    startsAt: Instant
    endsAt: Instant
    place: str | None


class LessonAnsweredBooking(TypedDict):
    bookingId: str
    startsAt: Instant
    endsAt: Instant


class LessonCard(TypedDict):
    requestId: str
    version: str
    requestedAt: Instant
    state: Literal["open", "waitlisted", "invited", "answered", "accepted", "declined", "withdrawn", "expired", "removed"]
    endReason: Literal["blocked", "taken_back", "coach_declined", "invite_declined", "invite_expired"] | None
    answeredBy: Literal["invite", "booking"] | None
    answeredRef: str | None
    coach: dict[str, str]
    askedBy: dict[str, str | None]
    player: dict[str, Any]
    kind: Literal["private", "hitting"]
    lengthMinutes: int
    priceCents: int | None
    position: int | None
    waitingCount: int
    invite: LessonInviteRef | None
    answeredBooking: LessonAnsweredBooking | None
    allowed: list[str]


class LessonRequestRow(TypedDict):
    id: str
    coachProviderId: str
    playerId: str
    bookedByUserId: str
    status: str
    kind: str
    inviteBookingId: str | None
    createdAt: Instant
    updatedAt: Instant


class WaitingRow(TypedDict):
    requestId: str
    playerId: str
    name: str
    photoUrl: str | None
    sub: str
    position: int
    allowed: list[str]


class LessonAvailabilityPlayer(TypedDict):
    playerId: str
    name: str
    junior: bool
    lengthMinutes: int | None
    priceCents: int | None
    alreadyAsked: bool
    requestId: str | None


class LessonAvailability(TypedDict):
    coachProviderId: str
    coachName: str
    version: str
    hasOpenTimes: bool
    players: list[LessonAvailabilityPlayer]


class TakeOfferNext(TypedDict):
    booking: Booking
    next: Literal["confirmed", "checkout", "mark_sent"]
    checkoutUrl: str | None


class LimitSave(TypedDict):
    sessionId: str
    capacity: int
    booked: int
    offeredCount: int
    offeredTo: list[str]
    message: str


class MoveDateRef(TypedDict):
    sessionId: NotRequired[str]
    dayId: NotRequired[str]
    startsAt: Instant
    endsAt: Instant
    place: str | None


class MoveAnswersResult(TypedDict):
    card: MoveCard
    movedDates: list[MoveDateRef]


class MoveConflictDetails(TypedDict):
    reason: str
    card: NotRequired[MoveCard]


class MoveProblem(TypedDict):
    code: str
    message: str
    details: MoveConflictDetails


class MoveConflict(TypedDict):
    error: MoveProblem


class MoveChangeRow(TypedDict):
    id: str
    kind: MoveChangeKind
    askedBy: MoveAskedBy
    askedByUserId: str
    providerId: str
    state: MoveChangeState
    appliedBy: MoveAppliedBy | None
    endReason: MoveEndReason | None
    endedByUserId: str | None
    replacedBy: str | None
    supersedes: str | None
    reasonKey: MoveReasonKey | None
    note: str | None
    ifDeclined: MoveIfDeclined | None
    answerBy: Instant
    coachAnswer: MoveCoachAnswer | None
    seq: int
    rosterHash: str
    priceHash: str
    endedAt: Instant | None
    appliedAt: Instant | None
    createdAt: Instant


class MoveDateRow(TypedDict):
    id: str
    changeId: str
    sessionId: str | None
    dayId: str | None
    changes: list[MoveDateChange]
    oldStartsAt: Instant | None
    oldEndsAt: Instant | None
    newStartsAt: Instant | None
    newEndsAt: Instant | None
    oldCourtId: str | None
    newCourtId: str | None
    oldPlace: str | None
    newPlace: str | None
    state: MoveDateState


class MoveAnswerRow(TypedDict):
    changeId: str
    playerId: str
    familyUserId: str
    answer: MoveAnswerState
    answeredAt: Instant | None
    backTotalCents: int | None
    backJson: str | None


class PreviewBooked(TypedDict):
    families: int
    players: int
    names: list[str]
    countAs: Literal["families", "players"]


class PreviewEndpoint(TypedDict):
    startsAt: Instant
    endsAt: Instant
    place: str | None


class PreviewDate(TypedDict):
    sessionId: NotRequired[str]
    dayId: NotRequired[str]
    title: str
    kind: MoveDateKind
    old: PreviewEndpoint
    new: PreviewEndpoint
    booked: int


class PreviewClash(TypedDict):
    date: str
    title: str
    startsAt: Instant
    endsAt: Instant


class PreviewRefusal(TypedDict):
    reason: str
    title: str | None
    startsAt: Instant | None
    endsAt: Instant | None


class CoachMovePreview(TypedDict):
    version: str
    kind: MoveChangeKind
    onlyInvited: bool
    reasonNeeded: bool
    booked: PreviewBooked
    dates: list[PreviewDate]
    clashes: list[PreviewClash]
    refusal: PreviewRefusal | None


class MoveRequestOutcome(TypedDict):
    card: MoveCard | None
    movedDates: list[MoveDateRef]


class PreviewConflictDetails(TypedDict):
    reason: str
    preview: CoachMovePreview


class PreviewProblem(TypedDict):
    code: str
    message: str
    details: PreviewConflictDetails


class PreviewConflict(TypedDict):
    error: PreviewProblem


class BookedPlayer(TypedDict):
    bookingId: str
    playerId: str | None
    playerName: str
    junior: bool
    status: BookingStatus
    playerUserId: NotRequired[str | None]
    guardianUserId: NotRequired[str | None]
    guardianName: NotRequired[str | None]


class SessionBooked(TypedDict):
    sessionId: str
    players: list[BookedPlayer]


class RegisteredPlayer(TypedDict):
    registrationId: str
    playerId: str | None
    playerName: str
    junior: bool
    status: str
    playerUserId: NotRequired[str | None]
    guardianUserId: NotRequired[str | None]
    guardianName: NotRequired[str | None]


class EventBooked(TypedDict):
    eventId: str
    players: list[RegisteredPlayer]


class AttendancePlayer(TypedDict):
    playerId: str | None
    name: str
    came: bool | None


class SessionAttendance(TypedDict):
    sessionId: str
    changeable: bool
    players: list[AttendancePlayer]


class TodoFieldItem(TypedDict):
    cardKind: Literal["move", "join", "lesson", "offer", "attendance", "bill"]
    card: dict[str, Any]


class TodoDay(TypedDict):
    date: str
    label: str
    changed: bool


class TodoPerson(TypedDict):
    playerId: str | None
    name: str


class TodoAmount(TypedDict):
    text: str
    cents: int


class TodoReason(TypedDict):
    key: str
    label: str


class TodoPayee(TypedDict):
    name: str
    photoUrl: str | None


TodoSessionKind = Literal["lesson", "group", "hitting", "camp", "tournament"]


class TodoFields(TypedDict):
    group: Literal["reply", "pay", "confirm", "tasks", "done"]
    dueAt: str | None
    dueSoon: bool
    timeZone: str | None
    days: list[TodoDay]
    sessionKind: TodoSessionKind | None
    people: list[TodoPerson]
    amount: TodoAmount | None
    reason: TodoReason | None
    note: str | None
    allowed: list[str]
    change: dict[str, Any]
    level: str | None
    levelNeeds: str | None
    spotsLeft: int | None
    sentAt: str | None
    payee: TodoPayee | None


class CoachNextSession(TypedDict):
    ref: Literal["session", "day"]
    id: str
    kind: TodoSessionKind
    title: str
    startsAt: Instant
    playerId: str | None
    playerName: str


class CoachPrepaid(TypedDict):
    id: str
    label: str
    left: int
    of: int
    expiresAt: Instant | None


class CoachNext(TypedDict):
    providerId: str
    nextSession: CoachNextSession | None
    prepaid: list[CoachPrepaid]


class KnownChild(TypedDict):
    playerId: str
    name: str
    firstName: str


class FamilyInvite(TypedDict):
    playerId: str
    bookingId: str
    status: str


class AttendanceIfAbsent(TypedDict):
    text: str
    back: MoneyBack


class AttendanceFactPlayer(TypedDict):
    playerId: str | None
    bookingId: str
    name: str
    photoUrl: str | None
    came: bool | None
    ifAbsent: AttendanceIfAbsent | None


class AttendanceFacts(TypedDict):
    version: str
    players: list[AttendanceFactPlayer]


class SavedPlayer(TypedDict):
    playerId: str | None
    came: bool


class StudentFactSession(TypedDict):
    sessionId: str
    bookingId: str
    kind: Literal["private", "group", "hitting"]
    title: str
    startsAt: Instant
    endsAt: Instant
    timezone: str
    status: str


class StudentFactPack(TypedDict):
    id: str
    kinds: list[str]
    durationMinutes: int | None
    total: int
    used: int
    expiresAt: Instant | None


class StudentFactPayment(TypedDict):
    bookingId: str | None
    registrationId: str | None
    kind: Literal["booking", "registration"]
    day: str
    amountCents: int
    childNames: list[str]
    reportedBy: str | None
    sentCents: int | None
    sentMethod: str | None


class StudentFacts(TypedDict):
    sessions: list[StudentFactSession]
    packs: list[StudentFactPack]
    payments: list[StudentFactPayment]
