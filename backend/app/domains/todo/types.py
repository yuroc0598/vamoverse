from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal, TypedDict

from app.shared.types import PayMethod


class TodoBooking(TypedDict):
    id: str
    status: str
    playerName: str
    offeringId: str
    playerId: str | None
    kind: Literal["private", "semi_private", "group", "hitting"]
    everyWeeks: int | None
    self: bool
    title: str
    coach: str
    coachPhoto: str | None
    movedFrom: datetime | None
    movedAt: datetime | None
    moveCourtAt: datetime | None
    moveTimeAt: datetime | None
    startsAt: datetime
    timezone: str
    moved: bool
    offerUntil: datetime | None
    locationName: str | None


class TodoSignupOffer(TypedDict):
    id: str
    title: str
    timezone: str
    startsAt: datetime | None
    offerUntil: datetime | None


class TodoSignupInvite(TypedDict):
    id: str
    eventId: str
    optionId: str
    title: str
    playerName: str
    self: bool
    coach: str
    coachPhoto: str | None


class TimedRow(TypedDict):
    id: str
    at: datetime | None


@dataclass
class PayCtx:
    solo: dict[str, str] = field(default_factory=dict)
    generic: set[str] = field(default_factory=set)
    days: dict[str, str] = field(default_factory=dict)
    photos: dict[str, str | None] = field(default_factory=dict)


class PayerArt(TypedDict):
    payerId: str
    photo: str | None


class ChatBadge(TypedDict):
    unread: int
    todo: int
    total: int


class TodoJoinRequest(TypedDict):
    id: str
    playerName: str
    photoUrl: str | None
    title: str
    startsAt: datetime
    timezone: str
    sessionId: str
    messageableKind: bool


class TodoWaitlisted(TypedDict):
    id: str
    playerName: str
    photoUrl: str | None
    contactName: str
    payMethod: PayMethod | None
    sessionId: str


class TodoEndedSession(TypedDict):
    id: str
    title: str
    startsAt: datetime
    timezone: str


class TodoClaimRow(TypedDict):
    orderId: str | None
    sentAt: datetime
    sentMethod: str | None
    payerLabel: str
    payerIsPlayer: bool
    bookingIds: list[str]
    registrationIds: list[str]
    bookingId: str | None
    registrationId: str | None
    title: str
    amountCents: int
    markPaidMethod: str | None
    playerName: str


@dataclass
class ClaimTarget:
    cmd: str
    input: dict[str, str]
