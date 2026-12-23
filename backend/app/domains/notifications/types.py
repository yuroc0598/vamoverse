from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant

type ApnsResult = Literal["sent", "gone"]

type PushResult = Literal["sent", "skipped", "gone"]


class Email(TypedDict):
    to: str
    subject: str
    text: str
    html: str


class RenderedEmail(TypedDict):
    subject: str
    text: str
    html: str


class NotificationInput(TypedDict):
    userId: str
    kind: str
    title: str
    body: str
    link: NotRequired[str | None]
    dedupeKey: NotRequired[str | None]
    email: NotRequired[Literal[False]]
    sms: NotRequired[Literal[False]]
    push: NotRequired[Literal[False]]


class ApnsPush(TypedDict):
    token: str
    environment: Literal["sandbox", "production"]
    title: str
    body: str
    link: str | None
    badge: int | None


class NotificationPreferences(TypedDict):
    messages: bool
    groupUpdates: bool
    bookings: bool
    payments: bool
    invites: bool
    reminder24h: bool
    reminder2h: bool
    quietHours: bool
    quietFrom: str
    quietTo: str


class PreferenceChange(TypedDict, total=False):
    messages: bool
    groupUpdates: bool
    bookings: bool
    payments: bool
    invites: bool
    reminder24h: bool
    reminder2h: bool
    quietHours: bool
    quietFrom: str
    quietTo: str


class SessionIcs(TypedDict):
    title: str
    providerName: str
    startsAt: Instant
    endsAt: Instant
    locationName: str | None
    locationAddress: str | None
    locationNote: str | None
    note: str | None


class EventIcs(TypedDict):
    id: NotRequired[str]
    title: str
    organizer: str
    url: str
    location: NotRequired[str | None]


class DueNotification(TypedDict):
    id: str
    userId: str
    kind: str
    title: str
    body: str
    link: str | None
    emailStatus: str
    smsStatus: str
    pushStatus: str
    attempts: int
    email: str | None
    phone: str | None
    notifyEmail: bool
    notifySms: bool
    notifyPush: bool
    timezone: str | None
    dedupeKey: str | None
    createdAt: Instant
