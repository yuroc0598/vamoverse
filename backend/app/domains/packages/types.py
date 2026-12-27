from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.domains.payments.types import PayHow, PaymentStopped, PayOption
from app.domains.students.types import PairBlockState


class Package(TypedDict):
    id: str
    providerId: str
    name: str
    credits: int
    priceCents: int
    processingFeeCents: int
    totalCents: int
    validDays: int | None
    durationMinutes: int | None
    kinds: list[Literal["private", "semi_private", "group", "hitting"]]
    active: bool
    deletedAt: Instant | None


class PackagePurchase(TypedDict):
    id: str
    packageId: str
    providerId: str
    providerName: str
    ownerUserId: str
    name: str
    kinds: list[Literal["private", "semi_private", "group", "hitting"]]
    creditsTotal: int
    creditsUsed: int
    status: Literal["active", "canceled", "pending", "refunded"]
    durationMinutes: int | None
    expiresAt: Instant | None


class PurchaseDetail(TypedDict):
    payMethod: Literal["card", "venmo", "zelle", "cash"] | None
    priceCents: int
    id: str
    packageId: str
    providerId: str
    providerName: str
    ownerUserId: str
    name: str
    kinds: list[Literal["private", "semi_private", "group", "hitting"]]
    creditsTotal: int
    creditsUsed: int
    status: Literal["active", "canceled", "pending", "refunded"]
    durationMinutes: int | None
    expiresAt: Instant | None


class RecordedPurchase(PurchaseDetail):
    validDays: int | None


class CreditTarget(TypedDict):
    kind: Literal["private", "semi_private", "group", "hitting"]
    durationMinutes: int | None


class PendingPurchase(TypedDict):
    priceCents: int
    payMethod: str | None
    id: str
    packageId: str
    providerId: str
    providerName: str
    ownerUserId: str
    name: str
    kinds: list[Literal["private", "semi_private", "group", "hitting"]]
    creditsTotal: int
    creditsUsed: int
    status: Literal["active", "canceled", "pending", "refunded"]
    durationMinutes: int | None
    expiresAt: Instant | None
    paymentStopped: PaymentStopped | None


class QuotedPackage(TypedDict):
    id: str
    name: str
    credits: int
    priceCents: int
    durationMinutes: int | None
    kinds: list[Literal["private", "semi_private", "group", "hitting"]]
    validDays: int | None


class PackageQuote(TypedDict):
    package: QuotedPackage
    version: str
    payOptions: list[PayOption]
    suggestedMethod: Literal["card", "venmo", "zelle", "cash"] | None
    payHow: PayHow


class PurchaseRef(TypedDict):
    id: str


class PurchaseAnswer(TypedDict):
    purchase: PurchaseRef
    checkoutUrl: str | None
    message: NotRequired[str]


class PublicPackage(Package):
    blocked: PairBlockState


class PurchaseDone(TypedDict):
    purchase: PurchaseDetail
