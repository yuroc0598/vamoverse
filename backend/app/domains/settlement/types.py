from typing import NotRequired, TypedDict


class Effects(TypedDict):
    refunds: list[str]
    charges: list[str]
    checkouts: NotRequired[list[str]]
    dayBeforeBookingIds: NotRequired[list[str]]


class PaymentJobCounts(TypedDict):
    refunds: int
    charges: int


class CheckoutRecovery(TypedDict):
    checked: int
    expired: int
    completed: int
    kept: int
    failed: int


class StaleCheckout(TypedDict):
    leadId: str
    sessionId: str
