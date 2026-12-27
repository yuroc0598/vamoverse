from typing import Literal, TypedDict

from app.core.clock import Instant

type Provider = Literal["google", "outlook"]

type SyncConnectionState = Literal["not_connected", "choose_calendar", "connected", "needs_permission", "calendar_gone"]


class ConnectionRow(TypedDict):
    provider: Provider
    available: bool
    state: SyncConnectionState
    calendarName: str | None
    lastSyncedAt: Instant | None
    note: str | None


class Connections(TypedDict):
    providers: list[ConnectionRow]


class AuthorizationAnswer(TypedDict):
    authorizeUrl: str
    expiresAt: Instant


class CalendarChoice(TypedDict):
    ref: str
    name: str
    primary: bool


class Calendars(TypedDict):
    calendars: list[CalendarChoice]


class SyncEntry(TypedDict):
    uid: str
    title: str
    startsAt: Instant
    endsAt: Instant
    location: str | None
    text: str
    url: str
    cancelled: bool
