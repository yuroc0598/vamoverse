from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.shared.action_request import ActionRequest
from app.shared.fees import FeeBooking
from app.shared.types import DirectMethod, PayMethod

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.bookings.types import OwedBooking
    from app.domains.events.types import RegistrationRow


class MoneySummary(TypedDict):
    collectedCents: int
    paidOutsideCents: int
    rows: list[SummaryMoneyRow]
    refundedCents: int
    feesCents: int
    processingFeesCents: int
    owedCents: int
    owed: list[OwedRow]
    recent: list[RecentPayment]
    owedEvents: list[OwedEventRow]
    toRefund: list[ToRefundRow]
    notPaidPlayers: int
    notPaidTodo: str | None
    notPaidTitle: str
    claims: ClaimsGroup | None
    claimChecks: ClaimChecksGroup | None
    feeLabel: str
    comingUp: ComingUpGroup | None


class Target(TypedDict):
    bookingId: NotRequired[str | None]
    registrationId: NotRequired[str | None]


class ClaimCheckRow(TypedDict):
    id: str
    bookingId: str | None
    registrationId: str | None
    orderId: NotRequired[str | None]
    sharedOrder: NotRequired[bool]
    payerName: NotRequired[str]
    text: str
    yesLabel: str


class ClaimSqlRow(TypedDict):
    id: str
    providerId: str
    bookingId: str | None
    registrationId: str | None
    orderId: str | None
    sharedOrder: bool
    payerId: str
    payerName: str
    playerName: str
    coachName: str
    claimCents: int
    method: str
    claimedAt: Instant
    backCents: int
    recordedCents: int
    returnedCents: int
    gotCents: int | None
    goneCents: int
    goneSentCents: int
    leftOpenCents: int
    feeCents: int
    kind: str
    reason: str
    answeredAt: NotRequired[Instant | None]
    backUnsure: NotRequired[bool]
    startsAt: NotRequired[Instant | None]
    timezone: str
    title: str


class ClaimState(TypedDict):
    text: str
    messageLabel: str | None
    providerId: str


class OpenClaimCheck(TypedDict):
    providerId: str
    target: Target
    claimCents: int
    method: str
    claimedAt: str | datetime
    backCents: int
    beforeCents: NotRequired[int]
    overCents: NotRequired[int]
    reason: str
    feeCents: NotRequired[int | None]
    kind: NotRequired[Literal["no_show", "closed"] | None]


type PaymentPurpose = Literal["event", "booking", "package", "late_cancel_fee", "no_show_fee", "card_setup"]


class Payment(TypedDict):
    id: str
    providerId: str
    payerUserId: str
    purpose: PaymentPurpose
    bookingId: str | None
    packagePurchaseId: str | None
    registrationId: str | None
    amountCents: int
    processingFeeCents: int
    totalCents: int
    platformFeeCents: int
    refundRequestedCents: int
    refundedCents: int
    feeRefundRequestedCents: int
    processingFeeRefundedCents: int
    mode: Literal["checkout", "off_session"]
    paymentMethodId: str | None
    attempts: int
    status: Literal["canceled", "pending", "failed", "succeeded", "refunded", "partially_refunded", "disputed"]
    checkoutUrl: str | None
    checkoutSessionId: str | None
    paymentIntentId: str | None
    failureMessage: str | None
    createdAt: Instant
    quoteVersion: str | None
    quoteSnapshot: dict[str, Any] | None
    quoteOutcome: dict[str, Any] | None


class NewPayment(TypedDict):
    providerId: str
    payerUserId: str
    purpose: PaymentPurpose
    amountCents: int
    bookingId: NotRequired[str | None]
    packagePurchaseId: NotRequired[str | None]
    registrationId: NotRequired[str | None]
    processingFeeCents: NotRequired[int]
    orderId: NotRequired[str | None]


type OffSessionOutcome = dict[str, Any]

type ChargeOutcomeHandler = Callable[[Db, Payment, ChargeResult], Awaitable[None]]


class ChargeOutcome(TypedDict):
    payment: Payment
    ok: bool


class OpenMoney(TypedDict):
    owedCents: int
    gotItCents: int
    seenCents: int


class SentClaim(TypedDict):
    method: PayMethod
    at: Instant
    amountCents: int
    backCents: int
    checkId: str | None


class CountedClaim(SentClaim):
    overCents: int


class VenmoPay(TypedDict):
    handle: str | None
    appUrl: str
    webUrl: str
    qr: str | None


class ZellePay(TypedDict):
    qr: str | None
    contact: str | None


class HowToPay(TypedDict):
    method: Literal["venmo", "zelle", "cash"] | None
    amountCents: int
    amountText: str
    note: str
    payeeName: str
    venmo: VenmoPay | None
    zelle: ZellePay | None
    cash: bool
    sent: SentClaim | None
    notReceivedAt: Instant | None
    canMarkSent: bool
    sentLabel: str
    payNow: bool


class PayHowInput(TypedDict):
    payee: Payee
    accepted: list[PayMethod]
    chosen: NotRequired[str | None]
    amountCents: int
    note: str
    claim: OwedSqlRow | OwedBooking | RegistrationRow | ClaimColumns


class OwedSqlRow(TypedDict):
    acceptedMethods: list[PayMethod]
    amountCents: int
    bookingId: str | None
    registrationId: str | None
    cancelWindowHours: int
    canPayByCard: bool
    cardTiming: str | None
    lastRemindedAt: str | datetime | None
    methodText: str | None
    payerName: str
    paymentStatus: str
    payMethod: str | None
    playerName: str
    playerOwes: bool
    remindersSent: int
    sentClaim: SentClaim | None
    sentMethod: str | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int | None
    notReceivedAt: NotRequired[Instant | None]
    sessionId: str | None
    sessionTitle: str
    startsAt: Instant


class NoticeText(TypedDict):
    title: str
    body: str


class ClaimColumns(TypedDict):
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: Instant | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: Instant | None


class Payee(TypedDict):
    userId: str
    name: str
    venmoHandle: str | None
    venmoQr: str | None
    zelleQr: str | None
    zelleContact: str | None


class Receipt(TypedDict):
    id: str
    paidAt: Instant
    title: str
    amountCents: int
    amountText: str
    how: str
    providerName: str
    refundedText: str | None
    link: str


class HeldNotice(TypedDict):
    expiresAt: Instant
    text: str
    payLabel: str
    letGoLabel: str


type LedgerState = Literal["sent", "due", "failed", "paid", "refunded"]


class LedgerRow(TypedDict):
    id: str
    kind: Literal["booking", "registration", "purchase", "order", "payment"]
    ref: str
    side: Literal["pay", "receive"]
    amountCents: int
    amountText: str
    person: str
    personFull: str
    what: str
    photoUrl: str | None
    username: NotRequired[str | None]
    showUsername: NotRequired[bool]
    title: str
    whenText: str
    dateText: str
    at: Instant
    state: LedgerState
    cardFailed: NotRequired[bool]
    label: str
    method: Literal["card", "venmo", "zelle", "cash"] | None
    remindedText: str | None
    actions: list[StatusAction]
    destination: StatusDestination | None
    lessonsLeft: int | None
    useBy: str | None
    forText: str | None
    chargeAt: Instant | None
    priceCents: NotRequired[int]
    feeCents: NotRequired[int]
    sessionKind: NotRequired[Literal["lesson", "session", "camp"] | None]
    group: NotRequired[Literal[True]]
    messageRef: NotRequired[str]
    refund: NotRequired[bool]
    covers: NotRequired[list[str]]
    childrenText: NotRequired[str | None]


class MoneyLedger(TypedDict):
    timezone: str
    pendingCount: int
    pendingIncomplete: bool
    pending: list[LedgerRow]
    completed: list[CompletedMonth]
    nextBefore: str | None


class LedgerEvent(TypedDict):
    startsAt: Instant | None
    timezone: str
    firstDay: str | None
    sameDaySessions: NotRequired[int]


class EventWhen(LedgerEvent):
    lastDay: str | None


class RefundEventRow(EventWhen):
    bookingId: str | None
    registrationId: str | None
    player: str | None
    title: str
    what: str | None
    method: str | None
    price: int
    sessionId: str | None
    eventId: str | None
    rowId: str
    providerName: str | None
    payerName: str | None
    providerId: str | None
    payerId: str | None
    providerUserId: str | None
    sentAt: Instant | None
    createdAt: Instant
    pending: bool
    needsAck: bool
    isGroup: bool
    sessionKind: Literal["lesson", "session", "camp"] | None
    isKid: bool
    campDays: list[Instant] | None
    refundDays: list[Instant] | None
    billedDays: list[Instant] | None
    campStarts: list[Instant] | None
    feeDays: list[Instant] | None
    orderPos: int | None
    placedId: str | None


class LedgerRowPage(TypedDict):
    timezone: str
    before: str | None
    rowId: str


class CompletedRow(EventWhen):
    rowId: str
    at: Instant
    price: int
    fee: int
    method: str | None
    key: str
    providerId: str | None
    payerId: str | None
    providerName: str | None
    payerName: str | None
    playerId: NotRequired[str | None]
    player: str | None
    title: str
    what: str | None
    providerUserId: str | None
    orderId: str | None
    bookingId: str | None
    registrationId: str | None
    purchaseId: str | None
    isGroup: bool
    isKid: bool
    lessonsLeft: int | None
    expiresAt: Instant | None
    providerZone: str
    campDays: list[Instant] | None
    refundDays: list[Instant] | None
    billedDays: list[Instant] | None
    campStarts: list[Instant] | None
    feeDays: list[Instant] | None
    orderPos: int | None
    placedId: str | None
    orderSize: int


class MessageRefClaim(TypedDict):
    viewer: str
    rowId: str
    before: str | None
    timezone: str


type MessageRefCheck = dict[str, Any]

type MoneyRowType = Literal["dispute", "refund", "payment", "paid_outside", "sent_back"]


class MoneyRow(TypedDict):
    at: Instant
    type: MoneyRowType
    paymentId: str | None
    purpose: str
    description: str
    payerName: str
    amountCents: int
    processingFeeCents: int
    platformFeeCents: int
    netCents: int
    detail: str | None
    whoText: str
    fix: PaidFix | None


class MoneyTotals(TypedDict):
    collectedCents: int
    refundedCents: int
    platformFeesCents: int
    netCents: int
    processingFeesCents: int
    disputedCents: int
    paidOutsideCents: int
    paidOutsideCount: int


class MoneyMonth(TypedDict):
    month: str
    timezone: str
    collectedCents: int
    refundedCents: int
    platformFeesCents: int
    processingFeesCents: int
    netCents: int
    disputedCents: int
    paidOutsideCents: int
    paidOutsideCount: int
    monthText: str
    feeLabel: str
    sessionsCount: int
    eventDaysCount: int
    firstMonth: str
    rows: list[MoneyRow]


class StatusBookingRow(TypedDict):
    id: str
    orderId: str | None
    payMethod: str | None
    cardTiming: str | None
    base: int
    price: int
    feeShare: int | None
    sentCents: int | None
    sentMethod: str | None
    heldCents: int
    backCents: int | None
    recordedCents: int
    returnedCents: int
    gotCents: int | None
    goneCents: int
    goneSentCents: int
    leftOpenCents: int
    playerId: str | None
    player: str
    title: str
    firstDay: str | None
    lastDay: str | None
    paymentStatus: str
    status: str
    startsAt: Instant | None
    endsAt: Instant | None
    cancelWindowHours: float | None
    providerZone: str
    eventTitle: str | None
    timezone: str
    sessionId: str | None
    sameDaySessions: NotRequired[int]
    eventId: str | None
    orderPayer: bool
    bookedByViewer: bool
    cardOk: bool
    sentWays: list[str]
    accepted: list[str]
    playerOwes: bool
    lastRemindedAt: Instant | None
    lastManualAt: Instant | None
    campDays: list[Instant] | None
    billedDays: list[Instant] | None
    rowDays: list[Instant] | None
    campStarts: list[Instant] | None
    plannedAt: Instant | None
    cardSaved: bool
    isGroup: bool | None
    providerName: str | None
    providerUserId: str
    payerName: str
    payerUserId: str
    asPayer: bool
    asProvider: bool
    asEarly: bool
    sentAt: Instant | None
    isKid: bool


class StatusPurchaseRow(TypedDict):
    id: str
    payMethod: str | None
    price: int
    ownerName: str
    pack: str
    providerZone: str
    payerUserId: str
    providerName: str | None
    providerUserId: str
    asPayer: bool
    asProvider: bool
    createdAt: Instant
    credits: int
    creditsUsed: int
    expiresAt: Instant | None


class StatusTarget(TypedDict):
    kind: Literal["booking", "registration"]
    id: str


class ShownReport(TypedDict):
    backCents: int | None
    recordedCents: int
    leftOpenCents: int
    goneCents: int
    goneSentCents: int
    question: str | None


class PendingMember(FeeBooking):
    kind: Literal["booking", "registration", "purchase"]
    id: str
    orderId: str | None
    role: Literal["pay", "receive"]
    state: Literal["held", "sent", "due", "failed"]
    method: str | None
    cardTiming: str | None
    baseCents: int
    priceCents: int
    feeShareCents: int | None
    sentCents: int | None
    sentMethod: str | None
    heldCents: int
    report: NotRequired[ShownReport]
    person: str
    personFull: str
    counterpartUserId: str
    username: NotRequired[str | None]
    showUsername: NotRequired[bool]
    playerId: NotRequired[str | None]
    player: str
    title: str
    whenText: str
    firstDay: str | None
    at: Instant
    paymentStatus: str
    bookingStatus: str
    startsAt: Instant | None
    endsAt: Instant | None
    cancelWindowHours: float | None
    providerZone: str
    eventTitle: str | None
    timezone: str
    sessionId: str | None
    sameDaySessions: NotRequired[int]
    eventId: str | None
    orderPayer: bool
    bookedByViewer: bool
    early: bool
    cardOk: bool
    sentWays: list[str]
    accepted: list[str]
    playerOwes: bool
    lastRemindedAt: Instant | None
    isGroup: bool | None
    packCredits: int | None
    isKid: bool
    lessonsLeft: int | None
    useBy: str | None
    campDays: list[Instant] | None
    billedDays: list[Instant] | None
    rowDays: list[Instant] | None
    campStarts: list[Instant] | None
    lastManualAt: Instant | None
    chargeAt: Instant | None


class StatusViewer(TypedDict):
    userId: str
    providerId: str | None


class StatusScope(TypedDict):
    bookingIds: NotRequired[list[str]]
    registrationIds: NotRequired[list[str]]


class OrderStatus(TypedDict):
    ref: str
    scope: Literal["booking", "registration", "purchase", "order"]
    side: Literal["pay", "receive"]
    state: Literal["sent", "due", "failed"]
    held: bool
    method: Literal["card", "venmo", "zelle", "cash"] | None
    amountCents: int
    person: str
    personFull: str
    username: NotRequired[str | None]
    showUsername: NotRequired[bool]
    label: str
    chargeAt: Instant | None


type ActionKey = Literal[
    "pay", "tryAgain", "iPaid", "gotIt", "notReceived", "iRefunded", "remind", "checkout", "letGo", "changeMethod", "changePaid", "markNotPaid"
]


class StatusAction(TypedDict):
    key: ActionKey
    request: ActionRequest
    methods: NotRequired[list[str]]
    defaultMethod: NotRequired[str | None]
    confirm: NotRequired[str | None]
    command: NotRequired[str]
    input: NotRequired[dict[str, Any]]


class DirectRefundView(TypedDict):
    kind: Literal["booking", "registration"]
    ref: str | None
    title: str
    whenText: str
    method: str | None
    campPath: str | None
    zone: str


class DirectRefundShow(TypedDict):
    side: Literal["pay", "receive"]
    state: Literal["sent", "due", "refunded"]
    actions: list[StatusAction]


class StatusDestination(TypedDict):
    kind: Literal["lesson", "event"]
    path: str


class StatusGroup(TypedDict):
    status: OrderStatus
    members: list[PendingMember]
    orderId: str | None
    actions: list[StatusAction]
    destination: StatusDestination | None


class StatusLabel(TypedDict):
    side: Literal["pay", "receive"]
    state: str
    amountCents: int
    person: str
    method: str | None
    feeBill: NotRequired[bool]


class UndoPaymentRef(TypedDict):
    id: str
    status: str


class UndoCheckRow(TypedDict):
    id: str
    undo: NotRequired[MarkPaidUndo | None]
    paymentStatus: NotRequired[str | None]
    paidExternalAt: NotRequired[str | datetime | None]
    status: NotRequired[str | None]


class PendingGroups(TypedDict):
    groups: list[StatusGroup]
    omitted: int


class OrderRow(TypedDict):
    id: str
    kind: Literal["event", "booking"]
    payerUserId: str
    providerId: str
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None


class NewOrder(TypedDict):
    payerUserId: str
    providerId: str
    kind: Literal["event", "booking"]
    requestId: str
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None


class ClaimedPayment(TypedDict):
    playerId: str | None
    name: str
    cents: int
    method: str | None


class OrderItem(TypedDict):
    id: str
    playerId: str | None
    playerName: str
    priceCents: int
    feeCents: int
    status: str
    paymentStatus: str
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    sentAt: Instant | None


class PayFor(TypedDict):
    ids: list[str]
    playersText: str


class OrderSummary(TypedDict):
    id: str
    totalCents: int
    totalText: str
    playersText: str
    text: str
    paymentStopped: PaymentStopped | None


class PaymentStopped(TypedDict):
    at: Instant
    reason: str
    lines: list[str]
    oldTotalCents: int
    newTotalCents: int
    oldRefundCents: int
    newRefundCents: int


class OrderPage(TypedDict):
    order: OrderSummary | None
    manageUrl: str


class OrderCheckout(TypedDict):
    checkoutUrl: str


class HeldReleased(TypedDict):
    released: bool
    message: str


class PaymentCore(TypedDict):
    id: str
    providerId: str
    payerUserId: str
    purpose: str
    bookingId: str | None
    packagePurchaseId: str | None
    registrationId: str | None
    amountCents: int
    processingFeeCents: int
    totalCents: int
    platformFeeCents: int
    refundRequestedCents: int
    refundedCents: int
    feeRefundRequestedCents: int
    processingFeeRefundedCents: int
    mode: str
    paymentMethodId: str | None
    attempts: int
    status: str
    checkoutUrl: str | None
    paymentIntentId: str | None
    failureMessage: str | None
    createdAt: Instant


class PaymentRecord(PaymentCore):
    providerName: str


class RecentPayment(PaymentCore):
    payerName: str
    playerId: str | None
    student: bool


class Card(TypedDict):
    id: str


class CardManageAnswer(TypedDict):
    url: str
    saved: bool


class CustomerUser(TypedDict):
    id: str
    email: str | None
    phone: str | None
    name: str
    customerId: str | None


class ConnectedAccount(TypedDict):
    id: str
    email: str | None


class ProviderRow(TypedDict):
    accountId: str | None
    email: str | None
    userId: str
    payoutsDisconnected: NotRequired[bool]


class ProviderPlan(TypedDict):
    plan: PlanId
    accountId: str | None
    chargesEnabled: bool
    payoutsDisconnected: NotRequired[bool]


class OpenCheckoutItem(TypedDict):
    paymentId: str
    name: str
    amountCents: NotRequired[int]


class CheckoutTarget(TypedDict):
    bookingId: NotRequired[str | None]
    registrationId: NotRequired[str | None]
    orderId: NotRequired[str | None]


class RefundOptions(TypedDict):
    withFee: NotRequired[bool]
    feeCents: NotRequired[int | None]
    dayId: NotRequired[str | None]


class RefundSplit(TypedDict):
    amountCents: int
    processingFeeCents: int
    refundRequestedCents: int
    feeRefundRequestedCents: int


class RefundShare(TypedDict):
    price: int
    fee: int


class CheckoutRequest(TypedDict):
    paymentId: str
    mode: NotRequired[Literal["setup", "payment"]]
    customerId: str
    description: str
    amountCents: NotRequired[int]
    processingFeeCents: NotRequired[int]
    platformFeeCents: NotRequired[int]
    items: NotRequired[list[OpenCheckoutItem] | None]
    destinationAccountId: str | None
    successUrl: str
    cancelUrl: str
    expiresAt: datetime


class CheckoutSession(TypedDict):
    id: str
    url: str


class OffSessionCharge(TypedDict):
    paymentId: str
    customerId: str
    paymentMethodId: str
    description: str
    amountCents: int
    processingFeeCents: int
    platformFeeCents: NotRequired[int]
    destinationAccountId: str


class ChargeResult(TypedDict):
    ok: bool
    paymentIntentId: NotRequired[str]
    message: NotRequired[str]


class PaymentList(TypedDict):
    receipts: list[Receipt]
    payments: list[PaymentRecord]
    cardSaved: bool
    nextCursor: str | None


class PaymentLists(TypedDict):
    receipts: list[Receipt]
    payments: list[PaymentRecord]
    cardSaved: bool


class LedgerPage(MoneyLedger):
    nextCursor: str | None


class ThreadStarted(TypedDict):
    threadId: str


class RefundAcknowledged(TypedDict):
    acknowledged: bool


class ReminderSent(TypedDict):
    remindedAt: Instant
    nextAllowedAt: Instant | None


class ClaimAnswered(TypedDict):
    message: str


class PayoutStatus(TypedDict):
    chargesEnabled: bool
    payoutsEnabled: bool
    bankLast4: str | None
    bankName: str | None


class BankMask(TypedDict):
    last4: str
    bankName: str | None


class PlanInfo(TypedDict):
    label: str
    monthlyCents: int
    feeBps: int
    summary: str


class PlanAnswer(TypedDict):
    current: PlanId
    status: Literal["active", "past_due", "canceled"] | None
    plans: dict[str, PlanInfo]


class MonthCsv(TypedDict):
    filename: str
    csv: str


class LinkOut(TypedDict):
    url: str


type OutsideMethod = Literal["venmo", "zelle", "cash"]


class PaidFixTarget(TypedDict):
    bookingId: NotRequired[str]
    registrationId: NotRequired[str]


class PaidFixSource(TypedDict):
    current: str | None
    methods: list[str]
    reminds: bool
    what: str
    startsAt: Instant | None
    timezone: str
    payer: str


class MarkPaidWaysIds(TypedDict):
    bookingIds: NotRequired[list[str]]
    registrationIds: NotRequired[list[str]]


class MarkPaidWays(TypedDict):
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None


class PaidFix(TypedDict):
    target: PaidFixTarget
    methods: list[OutsideMethod]
    current: Literal["venmo", "zelle", "cash"] | None
    changeLabel: str
    notPaidLabel: str
    notPaidConfirm: str


class PayMethodSource(TypedDict):
    userId: str
    name: str
    venmoHandle: str | None
    venmoQr: str | None
    zelleQr: str | None
    zelleContact: str | None
    takesCash: bool
    chargesEnabled: bool
    hasAccount: bool
    paySetUp: bool


type QrKind = Literal["venmo", "zelle"]


class MethodChoice(TypedDict):
    value: PayMethod
    allowed: bool
    reason: Literal["payouts_not_connected", "venmo_not_set_up", "zelle_not_set_up", "cash_off"] | None
    message: str | None


class PayHow(TypedDict):
    venmoHandle: str | None
    venmoQr: str | None
    zelleQr: str | None
    zelleContact: str | None
    takesCash: bool
    methodChoices: list[MethodChoice]


class GetPaidMethod(TypedDict):
    method: Literal["card", "venmo", "zelle", "cash"]
    on: bool
    summary: str
    hasQr: bool
    reason: Literal["payouts_not_connected", "venmo_not_set_up", "zelle_not_set_up", "cash_off"] | None


class GetPaid(TypedDict):
    methods: list[GetPaidMethod]
    ready: bool
    venmoHandle: str | None
    venmoQr: str | None
    zelleQr: str | None
    zelleContact: str | None
    takesCash: bool
    methodChoices: list[MethodChoice]


class PayOption(TypedDict):
    method: PayMethod
    priceCents: int
    processingFeeCents: int
    totalCents: int
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None


class PayChoice(TypedDict):
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None


class TitlesUsing(TypedDict):
    titles: list[str]
    owedCount: int


class MethodCheck(TypedDict):
    methods: list[PayMethod]
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None


class QrUpload(TypedDict):
    kind: str
    data: str


type PlanId = Literal["pro", "free"]


class ProcessorEvent(TypedDict):
    type: str
    paymentId: NotRequired[str]
    paymentIntentId: NotRequired[str | None]
    sessionId: NotRequired[str | None]
    card: NotRequired[Card | None]
    cardId: NotRequired[str]
    refundedCents: NotRequired[int]
    accountId: NotRequired[str]
    chargesEnabled: NotRequired[bool]
    payoutsEnabled: NotRequired[bool]
    providerId: NotRequired[str]
    subscriptionId: NotRequired[str]
    status: NotRequired[str]
    periodEnd: NotRequired[datetime | None]


class WebhookEvent(TypedDict):
    eventId: str
    event: ProcessorEvent


class CheckoutLookup(TypedDict):
    state: str
    paymentIntentId: NotRequired[str]
    card: NotRequired[Card | None]


class SubscriptionCheckout(TypedDict):
    customerId: str
    providerId: str


class MarkPaidUndo(TypedDict):
    status: str
    paymentStatus: str
    payMethod: str | None
    sentMethod: str | None
    sentAt: str | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: str | None
    balanceDueCents: int | None
    paidExternalCents: NotRequired[int]
    cardTiming: NotRequired[str | None]
    receiptId: str | None
    payments: list[UndoPaymentRef]
    part: NotRequired[bool]


class BookingTarget(TypedDict):
    bookingId: str
    dayId: NotRequired[str | None]


class RegistrationTarget(TypedDict):
    registrationId: str
    dayId: NotRequired[str | None]


type RefundTarget = BookingTarget | RegistrationTarget


class RefundDue(TypedDict):
    amountCents: int
    method: DirectMethod
    payeeName: str
    confirm: str


class RefundSent(TypedDict):
    amountCents: int
    method: DirectMethod
    payeeName: str
    at: Instant
    text: str


class RefundSums(TypedDict):
    refundOpenCents: int
    refundOpenMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentCents: int
    refundSentMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentAt: Instant | None


class RefundViews(TypedDict):
    refundDirect: RefundDue | None
    refundSent: RefundSent | None


class RefundCtx(TypedDict):
    playerName: str
    payeeName: str
    timeZone: str


class ToRefund(TypedDict):
    bookingId: str | None
    registrationId: str | None
    playerName: str
    payerName: str
    title: str
    amountCents: int
    method: DirectMethod
    reasons: list[str]
    reasonText: str
    since: Instant
    confirm: str


class PlayerTag(TypedDict):
    playerId: str | None
    student: bool


class MarkPaidOffer(TypedDict):
    markPaid: bool


class SummaryMoneyRow(MoneyRow):
    playerId: str | None
    student: bool


class OwedBase(TypedDict):
    bookingId: str | None
    sessionId: str | None
    playerName: str
    whoText: str
    sessionTitle: str
    startsAt: Instant
    amountCents: int
    payMethod: str | None
    paymentStatus: str
    lastRemindedAt: Instant | None
    remindersSent: int
    remindedText: str | None
    canRemind: bool
    canPayByCard: bool
    sentClaim: SentClaim | None
    markPaidConfirm: str
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    actions: MarkPaidOffer
    markPaidLabel: str


class OwedRow(OwedBase, PlayerTag):
    pass


class UpcomingBase(TypedDict):
    bookingId: str | None
    sessionId: str | None
    whoText: str
    sessionTitle: str
    startsAt: Instant
    amountCents: int
    payMethod: str | None
    methodText: str | None
    markPaidConfirm: str
    actions: MarkPaidOffer
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    markPaidLabel: str


class UpcomingRow(UpcomingBase, PlayerTag):
    pass


class OwedEventRow(TypedDict):
    markPaidLabel: str
    registrationId: str
    eventId: str
    playerName: str
    whoText: str
    markPaidConfirm: str
    payMethod: str | None
    methodText: str | None
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    eventTitle: str
    firstDay: str
    amountCents: int
    lastRemindedAt: Instant | None
    remindedText: str | None
    remindersSent: int
    canRemind: bool
    sentClaim: SentClaim | None
    actions: MarkPaidOffer
    playerId: str | None
    student: bool


class ToRefundRow(ToRefund):
    playerId: str | None
    student: bool


class ClaimRow(TypedDict):
    orderId: str | None
    bookingIds: list[str]
    registrationIds: list[str]
    bookingId: str | None
    registrationId: str | None
    sessionId: str | None
    eventId: str | None
    playerName: str
    photoUrl: str | None
    payerName: str
    whoText: str
    title: str
    whenText: str
    text: str
    amountCents: int
    markPaidConfirm: str
    markPaidMethods: list[OutsideMethod]
    markPaidMethod: OutsideMethod | None
    playerId: str | None
    student: bool


class ClaimsGroup(TypedDict):
    title: str
    rows: list[ClaimRow]


class ClaimChecksGroup(TypedDict):
    title: str
    rows: list[ClaimCheckRow]


class ComingUpGroup(TypedDict):
    title: str
    amountCents: int
    rows: list[UpcomingRow]


class CompletedMonth(TypedDict):
    month: str
    monthText: str
    rows: list[LedgerRow]


type SimulatedAction = Literal["connect", "checkout", "subscribe", "cancel_subscription", "manage_card"]


class CheckoutGroup(TypedDict):
    amount: int
    fee: int
    names: list[str]


class DescribedPayment(TypedDict):
    payment: Payment
    group: CheckoutGroup | None
    setupText: str | None
    cancelUrl: str | None


class ToPayCard(FeeBooking):
    priceCents: int
    feeShareCents: int | None


class ToPayOrCard(TypedDict):
    ways: list[str]
    card: ToPayCard | None


class DueInfo(TypedDict):
    method: str | None
    failed: bool
    failedAt: Instant | None
    dueAt: Instant
    startsAt: Instant
    timeZone: str
    event: bool


class ToPayRow(TypedDict):
    names: str
    self: bool
    playerId: str | None
    managed: bool
    coachName: str
    coachUsername: NotRequired[str | None]
    showUsername: NotRequired[bool]
    note: str | None
    waiting: bool
    cardFailed: bool
    feeKind: Literal["no_show", "late_cancel"] | None
    orderId: str | None
    dueText: str | None
    due: DueInfo | None
    card: ToPayCard | None
    orCard: ToPayOrCard | None
    claim: str | None
    claimCents: int
    bookingId: str | None
    registrationId: str | None
    playerName: str
    title: str
    whenText: str
    amountCents: int
    amountText: str
    howText: str | None
    method: str | None
    link: str
    held: bool
    cardSetup: bool
    acceptedMethods: list[str]
    dueAt: Instant | None
    scheduled: bool
    chargeAt: Instant | None
    timeZone: str | None


class GroupedPayRow(ToPayRow):
    lines: int
    failedCents: int
    kids: list[str]
    playerIds: list[str | None]
    allManaged: bool
    kidName: str


class HeldPaySqlRow(TypedDict):
    playerName: str
    self: bool
    playerId: str | None
    managed: bool
    orderId: str | None
    bookingId: str | None
    registrationId: str | None
    title: str
    startsAt: Instant | None
    timezone: str
    dates: list[str]
    label: str | None
    until: Instant
    amountCents: int
    acceptedMethods: list[str]
    cardSetup: bool


class LessonPaySqlRow(TypedDict):
    playerName: str
    self: bool
    playerId: str | None
    managed: bool
    coach: str
    coachUserId: str
    notArrived: bool
    amountCents: int
    claimCents: int | None
    status: str
    acceptedMethods: list[str]
    state: str
    orderId: str | None
    method: str | None
    failedAt: Instant | None
    dueAt: Instant
    owedSince: Instant
    startsAt: Instant
    timezone: str
    priceCents: int
    feeShareCents: int | None
    owedCents: int
    bookingPurpose: bool
    sentMethod: str | None
    id: str
    title: str
    endsAt: Instant
    windowHours: int
    cardTiming: str | None
    plannedAt: Instant | None
    cardSaved: bool


class CampPaySqlRow(TypedDict):
    playerName: str
    self: bool
    playerId: str | None
    managed: bool
    coach: str
    coachUserId: str
    notArrived: bool
    amountCents: int
    claimCents: int | None
    status: str
    acceptedMethods: list[str]
    orderId: str | None
    method: str | None
    dueAt: Instant
    firstAt: Instant | None
    timezone: str
    dates: list[str]
    label: str
    kind: str
    id: str
    title: str
    sentMethod: str | None


class ToPayRead(TypedDict):
    toPay: ToPay | None
    solo: dict[str, str]
    regMembers: dict[str, list[str]]


class ToPayItem(TypedDict):
    orderId: str | None
    dueText: str | None
    bookingId: str | None
    registrationId: str | None
    playerName: str
    title: str
    whenText: str
    amountCents: int
    amountText: str
    howText: str | None
    link: str
    method: str | None
    names: str
    whose: str
    atCourt: bool
    coachName: str
    coachUsername: NotRequired[str | None]
    showUsername: NotRequired[bool]
    note: str | None
    waiting: bool
    cardFailed: bool
    feeKind: Literal["no_show", "late_cancel"] | None
    reported: bool
    held: bool
    cardSetup: bool
    acceptedMethods: list[str]
    dueAt: Instant | None
    scheduled: bool
    chargeAt: Instant | None
    timeZone: str | None


class ToPay(TypedDict):
    title: str
    totalCents: int
    count: int
    scheduledCents: int
    items: list[ToPayItem]


class OrderPaymentLine(TypedDict):
    whenText: str
    place: str | None
    playersText: str
    amountCents: int
    lateFeeCents: int
    lateBilled: bool
    cancelled: bool
    billed: bool
    backText: str | None


class OrderPaymentTarget(TypedDict):
    kind: Literal["booking", "registration"]
    id: str


class OrderPayment(TypedDict):
    title: str
    amountCents: int
    dateText: str
    method: str | None
    status: Literal["paid", "due", "failed", "sent"]
    fromName: str
    toName: str
    players: list[str]
    playersText: str
    cardFeeCents: int | None
    lines: list[OrderPaymentLine]
    lateFeeCents: int
    leftToPayCents: int
    orderStatus: str | None
    providerId: str
    eventId: str | None
    eventKind: Literal["camp", "clinic", "tournament"] | None
    messageTarget: OrderPaymentTarget
