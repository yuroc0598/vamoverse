from __future__ import annotations

from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.domains.payments.service.orders import MoneyBack

MoveChangeKind = Literal["one_on_one", "class"]
MoveAskedBy = Literal["coach", "player"]
MoveChangeState = Literal["open", "applied", "ended", "replaced"]
MoveAppliedBy = Literal["answers", "move_now"]
MoveEndReason = Literal["kept", "expired", "declined", "cancelled", "blocked"]
MoveDateKind = Literal["lesson", "group", "hitting", "camp", "tournament"]
MoveDateChange = Literal["time", "place"]
MoveDateState = Literal["open", "moved", "stayed", "cancelled"]
MoveBookingState = Literal["booked", "off", "cancelled"]
MoveAnswerState = Literal["pending", "yes", "no", "told", "seen", "cant"]
MoveReasonKey = Literal["court_availability", "weather", "sick", "injury", "work_school", "other", "new_time_doesnt_work", "new_place_doesnt_work"]
MoveIfDeclined = Literal["keep", "cancel"]
MoveCoachAnswer = Literal["pending", "yes", "no"]


class MoveReason(TypedDict):
    key: MoveReasonKey
    label: str


class MoveEndedBy(TypedDict):
    name: str
    isYou: bool


class MoveFamily(TypedDict):
    userId: str
    name: str


class MoveIfMoves(TypedDict):
    freeCancelUntil: Instant
    chargeAt: Instant | None
    chargedAtOnce: bool


class MoveClash(TypedDict):
    title: str
    startsAt: Instant
    endsAt: Instant


class MoveIfAccepts(TypedDict):
    short: str
    long: str


class MoveDateBooking(TypedDict):
    bookingId: NotRequired[str]
    registrationId: NotRequired[str]
    playerId: str
    state: MoveBookingState
    ifMoves: MoveIfMoves
    ifAccepts: MoveIfAccepts | None
    back: MoneyBack
    clashes: list[MoveClash]


class MoveEndpoint(TypedDict):
    startsAt: Instant
    endsAt: Instant
    place: str | None


class MoveDate(TypedDict):
    sessionId: NotRequired[str]
    dayId: NotRequired[str]
    title: str
    timezone: str
    kind: MoveDateKind
    changes: list[MoveDateChange]
    old: MoveEndpoint
    new: MoveEndpoint
    state: MoveDateState
    bookings: list[MoveDateBooking]


class MovePlayer(TypedDict):
    playerId: str
    name: str
    family: MoveFamily | None
    answer: MoveAnswerState | None
    allowed: list[Literal["answer", "ok", "cant_make_it"]]


class MoveCounts(TypedDict):
    accepted: int
    declined: int
    pending: int
    total: int


class MoveCard(TypedDict):
    changeId: str
    version: str
    kind: MoveChangeKind
    askedBy: MoveAskedBy
    askedByName: str
    state: MoveChangeState
    appliedBy: MoveAppliedBy | None
    endReason: MoveEndReason | None
    endedBy: MoveEndedBy | None
    replacedBy: str | None
    reason: MoveReason | None
    note: str | None
    ifDeclined: MoveIfDeclined | None
    answerBy: Instant
    coachAnswer: MoveCoachAnswer | None
    dates: list[MoveDate]
    players: list[MovePlayer]
    counts: MoveCounts
    allowed: list[Literal["answer", "retract", "change", "move_now"]]
