from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.accounts.types import Actor
from app.domains.schedule.types import SessionInvitee
from app.shared.action_request import ActionRequest
from app.shared.types import CalendarKind, PayMethod

if TYPE_CHECKING:
    from app.domains.payments.types import StatusGroup


class PayTagInfo(TypedDict):
    kind: Literal["paid", "prepaid"]
    text: str


class CalendarLink(TypedDict):
    sessionId: str | None
    eventId: str | None
    dayId: str | None
    bookingId: str | None
    registrationId: str | None


class CalendarItem(TypedDict):
    id: str
    kind: CalendarKind
    kindLabel: str
    offeringKind: NotRequired[Literal["private", "semi_private", "group", "hitting"] | None]
    title: str
    startsAt: Instant
    endsAt: Instant
    timeText: str
    place: str | None
    who: str | None
    dayText: str | None
    notPaid: str | None
    payTag: PayTagInfo | None
    invitees: NotRequired[list[SessionInvitee]]
    isInvite: NotRequired[bool]
    photoUrl: str | None
    alerts: list[str]
    open: bool
    cancelled: bool
    statusLabel: str | None
    link: CalendarLink


type CalendarSide = Literal["family", "teach", "play", "other"]

type CalendarState = Literal["confirmed", "cancelled", "pending", "unbooked"]


class Entry(TypedDict):
    date: str
    side: CalendarSide
    state: CalendarState
    counted: bool
    pending: bool
    eventId: str | None
    eventTitle: str | None
    offeringKind: Literal["private", "semi_private", "group", "hitting"] | None
    offeringId: str | None
    weekly: bool
    slots: bool
    item: CalendarItem


class EntryCtx(TypedDict):
    unpaid: UnpaidBy
    settled: dict[str, SettledMarks]
    invite_map: dict[str, list[SessionInvitee]]
    solo: dict[str, str]
    photos: dict[str, str | None]
    time_zone: str
    now: int


class CalendarFeed(TypedDict):
    httpsUrl: str
    webcalUrl: str
    googleUrl: str
    createdAt: Instant


type FeedResolution = dict[str, Any]


class Item(TypedDict):
    uid: str
    title: str
    startsAt: Instant
    endsAt: Instant
    cancelled: bool
    location: str | None
    description: str
    url: str


class DayScope(TypedDict):
    key: Literal["all", "teach", "play"]
    label: str


class TodoPerson(TypedDict):
    name: str
    photoUrl: str | None


class ActionConfirm(TypedDict):
    text: str
    confirmLabel: str


class Action(TypedDict):
    key: str
    label: str
    style: Literal["primary", "secondary"]
    command: str | None
    input: dict[str, str | bool | None] | None
    request: ActionRequest | None
    path: str | None
    confirm: ActionConfirm | None


class TodoCardX(TypedDict):
    r6: dict[str, Any]
    id: str
    kind: str
    text: str
    detail: NotRequired[str | None]
    badge: bool
    actions: list[Action]
    path: str
    person: TodoPerson | None


class Watch(TypedDict):
    actor: Actor
    name: str
    cards: list[TodoCardX]


class TodoCard(TypedDict):
    id: str
    kind: str
    text: str
    detail: NotRequired[str | None]
    badge: bool
    actions: list[Action]
    path: str
    person: TodoPerson | None


class TodoItem(TypedDict):
    id: str
    kind: str
    title: str
    context: str
    detail: str
    at: IsoInstant
    state: Literal["done", "open"]
    outcome: str | None
    completedAt: IsoInstant | None
    pending: str | None
    manual: Literal[False]
    path: str
    actions: list[Action]


class TodoPinned(TypedDict):
    title: Literal["To do"]
    count: int
    preview: str
    at: IsoInstant | None


class TodoHistory(TypedDict):
    days: int
    limit: int


class TodoThread(TypedDict):
    count: int
    pinned: TodoPinned
    open: list[TodoItem]
    done: list[TodoItem]
    history: TodoHistory


class EveryoneCameAnswer(TypedDict):
    marked: int
    message: str


class CalendarChip(TypedDict):
    key: str
    label: str
    color: int | None
    photoUrl: NotRequired[str | None]


class CalendarEmptyAction(TypedDict):
    label: str
    path: str


class CalendarEmpty(TypedDict):
    text: str
    action: CalendarEmptyAction


class PayInfo(TypedDict):
    key: Literal["sent", "paid", "pay_at_court", "not_paid"]
    label: str


class StatusInfo(TypedDict):
    key: Literal["cancelled", "late_cancelled", "invited", "requested", "waitlisted", "offered", "held", "attended", "no_show"]
    label: str


class Whose(TypedDict):
    key: str
    label: str
    color: int


class SeriesInfo(TypedDict):
    count: int
    startDate: str
    endDate: str
    label: str
    totalPriceCents: int
    priceText: str
    firstBookingId: str
    offeringId: str


class ZoneStamp(TypedDict):
    timezone: str
    zoneNote: str | None
    date: str
    timeText: str


class TeachItem(TypedDict):
    id: str
    kind: Literal["lesson", "group", "hitting", "camp", "tournament"]
    startsAt: Instant
    endsAt: Instant
    timezone: str
    zoneNote: str | None
    date: str
    timeText: str
    title: str
    place: str | None
    who: str | None
    whose: Whose
    pay: None
    payTag: PayTagInfo | None
    photoUrl: str | None
    notPaid: str | None
    status: StatusInfo | None
    alerts: list[str]
    clash: str | None
    path: str
    link: CalendarLink
    invitees: list[SessionInvitee]
    isInvite: bool


class BookingItem(TypedDict):
    id: str
    kind: Literal["lesson", "group", "hitting"]
    kindDetail: Literal["private", "semi_private", "group", "hitting"]
    priceCents: int
    startsAt: Instant
    endsAt: Instant
    timezone: str
    zoneNote: str | None
    date: str
    timeText: str
    title: str
    place: str | None
    who: str | None
    whose: Whose
    pay: PayInfo | None
    payTag: None
    photoUrl: str | None
    notPaid: None
    status: StatusInfo | None
    alerts: list[str]
    clash: str | None
    path: str
    link: CalendarLink
    invitees: list[SessionInvitee]
    isInvite: bool
    series: SeriesInfo | None
    whoPhotos: list[str]
    whoTotal: int


class SignupItem(TypedDict):
    id: str
    kind: Literal["camp", "tournament"]
    priceCents: int
    startsAt: Instant
    endsAt: Instant
    timezone: str
    zoneNote: str | None
    date: str
    timeText: str
    title: str
    place: str | None
    who: str | None
    whose: Whose
    pay: PayInfo | None
    payTag: None
    photoUrl: str | None
    notPaid: None
    status: StatusInfo | None
    alerts: list[str]
    clash: str | None
    path: str
    link: CalendarLink
    invitees: list[SessionInvitee]
    isInvite: bool
    whoPhotos: list[str]
    whoTotal: int


type ListItem = BookingItem | SignupItem | TeachItem


class CalendarList(TypedDict):
    today: str
    chips: list[CalendarChip]
    items: list[ListItem]
    empty: CalendarEmpty | None
    nextDate: str | None


class CoachDayItem(CalendarItem):
    side: CalendarSide
    state: CalendarState


class CoachDayBlock(TypedDict):
    id: str
    title: str
    hasNote: bool
    startsAt: Instant
    endsAt: Instant
    timeText: str
    weekly: bool
    repeatText: str | None


class CoachDayStart(TypedDict):
    date: str
    time: str


class BlockRow(TypedDict):
    date: str
    block: CoachDayBlock


class CoachDay(TypedDict):
    date: str
    isToday: bool
    canAdd: bool
    addStart: CoachDayStart | None
    title: str
    emptyText: str
    items: list[CoachDayItem]
    blocks: list[CoachDayBlock]


class CoachDays(TypedDict):
    timezone: str
    today: str
    title: str
    days: list[CoachDay]
    scopes: list[DayScope]


class WeekSummary(TypedDict):
    hours: str | None
    counts: str | None
    notBooked: str | None
    openTimes: int | None
    notConfirmed: int | None
    events: str | None
    emptyText: str | None


class CoachWeek(WeekSummary):
    start: str
    end: str
    title: str


class CoachWeeks(TypedDict):
    weeks: list[CoachWeek]


class ProviderFeedState(TypedDict):
    provider: Literal["google", "outlook"]
    state: Literal["subscribed", "link_ready", "disconnected"]


class ProviderFeeds(TypedDict):
    feeds: list[ProviderFeedState]


class ConnectedFeed(TypedDict):
    provider: Literal["google", "outlook"]
    state: Literal["subscribed", "link_ready"]
    httpsUrl: str


class DisconnectedFeed(TypedDict):
    provider: Literal["google", "outlook"]
    state: Literal["disconnected"]


class TodoList(TypedDict):
    badge: int
    cards: list[TodoCard]


TabKey = Literal["calendar", "lessons", "hitting", "events", "money"]
AddKey = Literal["lesson", "group", "hitting", "camp", "tournament"]
MenuKey = Literal["settings", "gettingPaid", "calendarSync"]


class NavTab(TypedDict):
    key: TabKey
    label: str
    badge: int | None


class AddChoice(TypedDict):
    key: AddKey
    label: str


class MenuChoice(TypedDict):
    key: MenuKey
    label: str


class CoachNav(TypedDict):
    tabs: list[NavTab]
    add: list[AddChoice]
    menu: list[MenuChoice]
    unreadNotifications: int
    today: str
    moneyNotice: str | None


type OfferingKind = Literal["private", "semi_private", "group", "hitting"]


class OfferingFacts(TypedDict):
    capacity: int
    durationMinutes: int
    priceCents: int | None
    perPlayer: bool
    audience: Literal["adults", "juniors", "all"]
    recurring: bool


class OfferingCard(TypedDict):
    id: str
    title: str
    displayTitle: str
    kind: OfferingKind
    kindLabel: str
    summary: str
    priceText: str
    cancelText: str
    seriesText: str | None
    statusLabel: str | None
    facts: OfferingFacts
    factLines: list[str]
    cancelLine: str
    whenText: str


class OfferingListItem(OfferingCard):
    type: Literal["offering"]
    lessonType: Literal["private", "group"] | None
    startYear: int | None
    hasIncome: bool


class EventListItem(TypedDict):
    id: str
    kind: Literal["camp", "match"]
    kindLabel: str
    title: str
    summary: str
    priceText: str
    cancelText: str
    cancelLine: str
    statusLabel: str | None
    whenText: str | None
    type: Literal["event"]
    lessonType: Literal["camps"]
    startYear: int | None
    hasIncome: bool


type OfferingListRow = OfferingListItem | EventListItem


class OfferingsAll(TypedDict):
    current: list[OfferingListRow]
    past: list[OfferingListRow]


class WhoseLookup(TypedDict):
    teach: Whose | None
    me: Whose
    kids: dict[str, Whose]
    chips: list[CalendarChip]


class ItemCtx(TypedDict):
    who: WhoseLookup
    view_tz: str | None
    claims: list[StatusGroup]
    mates: dict[str, list[str]]
    series_by_key: dict[str, SeriesInfo]


class BookingListRow(TypedDict):
    id: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    status: str
    paymentStatus: str
    payMethod: PayMethod | None
    cardTiming: str | None
    price: int
    playerId: str | None
    playerName: str
    self: bool
    holdUntil: datetime | None
    offerUntil: datetime | None
    title: str
    timezone: str
    startsAt: datetime
    endsAt: datetime
    cancelled: bool
    place: str | None
    coach: str
    coachPhoto: str | None
    minePhoto: str | None
    sessionId: str
    offeringId: str


class SignupListRow(TypedDict):
    id: str
    dayId: str
    eventId: str
    kind: str
    title: str
    timezone: str
    startsAt: datetime
    endsAt: datetime
    place: str | None
    status: str
    paymentStatus: str
    payMethod: PayMethod | None
    price: int
    playerId: str | None
    playerName: str
    self: bool
    holdUntil: datetime | None
    offerUntil: datetime | None
    dayNumber: int
    dayCount: int
    coach: str | None
    coachPhoto: str | None
    minePhoto: str | None


class PayTagRow(TypedDict):
    price: int
    status: str
    paymentStatus: str
    payMethod: PayMethod | None
    cardTiming: str | None


class TimePart(TypedDict):
    h: int
    min: str
    ap: str


class UnpaidBy(TypedDict):
    sessions: dict[str, set[str]]
    events: dict[str, set[str]]


class SettledMarks(TypedDict):
    credit: bool
    paid: bool


class CoachSessionRow(TypedDict):
    id: str
    offeringId: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    title: str
    startsAt: datetime
    endsAt: datetime
    status: str
    capacity: int
    courtStatus: str | None
    place: str | None
    weekly: bool
    slots: bool
    names: str | None
    cancelledNames: str | None
    lateNames: str | None
    seats: int
    invitedSeats: int
    confirmed: int
    requested: int
    offered: int


class CoachEventDayRow(TypedDict):
    id: str
    eventId: str
    kind: str
    title: str
    startsAt: datetime
    endsAt: datetime
    cancelled: bool
    place: str | None
    capacity: int | None
    signedUp: int
    dayNumber: int
    dayCount: int


class CoachOwnRow(TypedDict):
    id: str
    kind: Literal["booking", "signup"]
    title: str
    coach: str | None
    player: str | None
    startsAt: datetime
    endsAt: datetime
    cancelled: bool
    place: str | None
    self: bool
    guardian: bool


class OfferingRow(TypedDict):
    id: str
    title: str
    kind: Literal["private", "semi_private", "group", "hitting"]
    capacity: int
    slotsPerDay: int
    audience: str
    startDate: str
    startTime: str
    durationMinutes: int
    repeatWeekdays: list[int] | None
    priceCents: int
    methods: list[str]
    everyWeeks: int
    weeksLeft: int
    endDate: str | None
    students: str | None
    visibility: str
    past: bool


class HostedEventItem(TypedDict):
    id: str
    kind: str
    kindLabel: str
    title: str
    summary: str
    priceText: str
    cancelText: str
    cancelLine: str
    statusLabel: str | None
    whenText: str | None


class HostedEvent(TypedDict):
    past: bool
    at: str
    item: HostedEventItem


class EventDates(TypedDict):
    title: str
    dates: list[str]


class UpcomingGroup(TypedDict):
    date: str
    title: str
    items: list[CalendarItem]


class OfferingsTab(TypedDict):
    upcoming: list[UpcomingGroup]
    offerings: list[OfferingCard]
    upcomingEmpty: str
    offeringsEmpty: str | None
    emptyText: str | None
    addLabel: str
