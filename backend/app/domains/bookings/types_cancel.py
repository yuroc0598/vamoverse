from __future__ import annotations

from typing import Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.shared.action_request import ActionRequest

type CancelReasonKey = Literal["court_availability", "weather", "sick", "injury", "work_school", "other"]


class CancelPreviewLine(TypedDict):
    way: Literal["card", "direct", "open", "card_later", "prepaid", "nothing"]
    method: str | None
    amountCents: int
    priceCents: int | None
    cardFeeCents: int | None
    lessons: int | None
    ifArrived: NotRequired[bool]
    orderId: NotRequired[str | None]


class CancelPreviewFamily(TypedDict):
    name: str
    lines: list[CancelPreviewLine]


class CancelPreviewSession(TypedDict):
    id: str
    title: str
    startsAt: Instant


class CancelPreviewReported(TypedDict):
    name: str
    amountCents: int


class CancelPreviewTold(TypedDict):
    count: int
    unit: Literal["family", "player"]
    names: list[str]


class CoachCancelPreview(TypedDict):
    version: str
    reasonNeeded: bool
    empty: bool
    sessions: list[CancelPreviewSession]
    told: CancelPreviewTold
    waitlistCount: int
    invitesClose: int
    invitesStay: int
    cardCents: int
    coachCents: int
    reportedPayments: list[CancelPreviewReported]
    families: list[CancelPreviewFamily]


class CancelToSendMark(TypedDict):
    title: str
    body: str
    button: str
    command: str
    input: dict[str, Any]
    request: ActionRequest


class CancelToSendRow(TypedDict):
    bookingId: str
    refundId: str | None
    playerName: str
    parentName: str
    amountCents: int
    way: Literal["venmo", "zelle", "cash"]
    line: str
    markSent: CancelToSendMark


class CancelToCheckRow(TypedDict):
    bookingId: str
    playerName: str
    line: str


class CancelUnpaidRow(TypedDict):
    bookingId: str
    playerName: str


class SessionCancelSums(TypedDict):
    autoBackCents: int
    toSendCents: int


class SessionCancelSummary(TypedDict):
    reason: str | None
    reasonKey: str | None
    note: str | None
    cancelledBy: str
    cancelledAt: Instant | None
    headline: str
    cardBackCents: int
    cardFeeBackCents: int
    toSend: list[CancelToSendRow]
    toCheck: list[CancelToCheckRow]
    unpaid: list[CancelUnpaidRow]
    sums: SessionCancelSums
