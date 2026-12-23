from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant

type Source = Literal["invite", "request", "booking", "phone_invite"]

type ConnectionState = Literal["sent", "received", "connected"] | None


class RequestPerson(TypedDict):
    userId: str
    name: str
    username: str | None
    photoUrl: str | None
    city: str | None
    roleLabel: str


class PersonRow(TypedDict):
    userId: str
    name: str
    username: str | None
    photoUrl: str | None
    role: str
    city: str | None


class OpenRequest(TypedDict):
    id: str
    mine: bool


class IncomingRequestRow(TypedDict):
    id: str
    fromUserId: str
    fromName: str


class TargetProfile(TypedDict):
    name: str
    photoUrl: str | None


class BlockReport(TypedDict):
    reason: str | None


class IncomingRequest(TypedDict):
    requestId: str
    person: RequestPerson
    note: str | None
    sentAt: Instant


class OutgoingRequest(TypedDict):
    requestId: str
    person: RequestPerson
    sentAt: Instant


class PastInvitation(TypedDict):
    requestId: str
    person: RequestPerson
    note: str | None
    status: Literal["accepted", "declined"]
    direction: Literal["incoming", "outgoing"]
    decidedAt: Instant


class RequestsList(TypedDict):
    incoming: list[IncomingRequest]
    outgoing: list[OutgoingRequest]
    past: list[PastInvitation]


class RequestResult(TypedDict):
    requestId: str
    state: Literal["sent"]


class AcceptResult(TypedDict):
    threadId: str


class HideResult(TypedDict):
    hidden: bool


class Mine(TypedDict):
    eligible: bool
    code: NotRequired[str]
    path: NotRequired[str]


class Preview(TypedDict):
    available: bool
    name: NotRequired[str]
    photoUrl: NotRequired[str | None]
    state: NotRequired[str]


class Submit(TypedDict):
    available: NotRequired[bool]
    state: NotRequired[ConnectionState]
