from typing import NotRequired, TypedDict


class UndecidedMove(TypedDict):
    changeId: str
    sessionId: str | None
    dayId: str | None
    wholeDate: bool
    endedByUserId: str | None


class Effects(TypedDict):
    refunds: list[str]
    charges: list[str]
    checkouts: NotRequired[list[str]]
    dayBeforeBookingIds: NotRequired[list[str]]
    undecidedMoves: NotRequired[list[UndecidedMove]]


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
