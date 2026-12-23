from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant, IsoInstant
from app.domains.accounts.types import Actor
from app.domains.students.types import PickerRoleLabel
from app.shared.types import ChatUpdateActor

if TYPE_CHECKING:
    from app.core.db import Db

type BusyReason = Literal["adult_groups_busy", "deletion_busy"]


class AcquireOptions(TypedDict):
    budgetMs: float
    reason: BusyReason
    now: NotRequired[Callable[..., Any]]


class WebBinding(TypedDict):
    authKind: NotRequired[Literal["web", "app"] | None]
    authSessionKey: NotRequired[str | None]
    chatBoundary: NotRequired[Any]


class AnchoredWindow(TypedDict):
    anchorId: str
    thread: ThreadView
    messages: list[Message]
    hasOlder: bool
    hasNewer: bool


class ThreadMessages(TypedDict):
    thread: ThreadView
    messages: list[Message]
    nextCursor: str | None


class MessagesPage(TypedDict):
    thread: ThreadView
    messages: list[Message]
    chatBoundary: str | None
    nextCursor: str | None


class BookDraft(TypedDict):
    players: list[Person]
    date: str | None
    startTime: str | None


class PinChange(TypedDict):
    unchanged: bool
    pinId: str | None
    announcementId: str | None
    messageId: str | None
    pins: PinsPage


class GroupDetailsEdit(TypedDict):
    threadId: str
    time: str
    place: PlaceRef
    description: str | None
    plan: str | None


class GroupDetails(TypedDict):
    threadId: str
    kind: Literal["group", "offering", "event"]
    title: str
    ended: bool
    time: str | None
    place: PlaceRef | None
    description: str | None
    plan: str | None
    pins: PinsPage
    announcements: AnnouncementsPage
    members: list[DetailsMember]
    memberCount: int
    membersTruncated: bool
    can: GroupAbilities
    unavailable: tuple[Literal["photos"]]


class GroupAbilities(TypedDict):
    edit: bool
    announce: bool
    pin: bool


class DetailsMember(TypedDict):
    coach: bool
    profile: ProfileTarget | None
    label: str
    photoUrl: str | None
    tap: NotRequired[MemberTap | None]
    me: bool
    shownAs: ShownAs


class Facts(TypedDict):
    time: str | None
    place: PlaceRef | None
    description: str | None


class OwnDetails(TypedDict):
    plan: str | None
    description: str | None
    timeText: str | None
    placeName: str | None
    placeNote: str | None


class PlaceRef(TypedDict):
    name: str | None
    note: str | None


class JumpRef(TypedDict):
    messageId: str


class PinItem(TypedDict):
    id: str
    kind: str
    label: str
    text: str
    sentAt: Instant
    author: RecordAuthor
    jump: JumpRef | None
    mentionSpans: NotRequired[list[MentionSpan]]


class AnnouncementItem(TypedDict):
    id: str
    label: str
    text: str
    sentAt: Instant
    pinned: bool
    author: RecordAuthor
    jump: JumpRef | None
    mentionSpans: NotRequired[list[MentionSpan]]


class PinsPage(TypedDict):
    items: list[PinItem]
    next: str | None


class AnnouncementsPage(TypedDict):
    items: list[AnnouncementItem]
    next: str | None


class DetailsChanged(TypedDict):
    changed: bool


class NewGroupRow(TypedDict):
    userId: str
    name: str
    username: str
    photoUrl: str | None
    area: str | None
    selfNtrp: float | None
    selfUtrSingles: float | None
    roleLabel: str | None
    isProvider: bool


class GroupPerson(TypedDict):
    userId: str
    name: str
    username: str
    photoUrl: str | None
    area: str | None
    ntrp: float | None
    utr: float | None


class NewGroupPerson(TypedDict):
    userId: str
    name: str
    username: str
    photoUrl: str | None
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: str | None
    isStudent: bool


class NewGroupPeople(TypedDict):
    people: list[NewGroupPerson]


class NewGroupPayload(TypedDict):
    requestId: str
    name: str
    userIds: list[str]


class NewGroupResult(TypedDict):
    threadId: str
    created: bool


class AddMembersPayload(TypedDict):
    threadId: str
    userIds: list[str]


class AddMembersResult(TypedDict):
    memberCount: int


class RemoveMemberPayload(TypedDict):
    threadId: str
    memberRef: str


class RemoveMemberResult(TypedDict):
    removed: bool


class RenamePayload(TypedDict):
    threadId: str
    name: str


class RenameResult(TypedDict):
    title: str


class Viewer(TypedDict):
    actor: Actor
    viewerHost: bool
    owner: bool


class RecordAuthor(TypedDict):
    label: str
    photoUrl: str | None
    coach: bool
    shownAs: ShownAs


class GroupPosted(TypedDict):
    status: Literal["posted"]
    audiences: list[UpdateAudience]


class GroupSkipped(TypedDict):
    status: Literal["skipped"]
    reason: str


class GroupFailed(TypedDict):
    status: Literal["failed"]
    reason: str


type GroupLine = GroupPosted | GroupSkipped | GroupFailed


class GroupSession(TypedDict):
    id: str
    offeringId: str
    title: str
    providerName: str
    timezone: str
    startsAt: Instant


class MentionSpan(TypedDict):
    start: int
    end: int
    label: str


class MentionSource(TypedDict):
    key: str
    messageId: str
    body: str


class MentionSpanInput(TypedDict):
    ref: str
    start: int
    end: int


type ThreadKind = Literal["direct", "group", "offering", "event", "pair", "adult_group"]

type ChatMode = Literal["chat", "announcement"]


class Thread(TypedDict):
    id: str
    kind: ThreadKind
    title: str
    username: str | None
    photoUrl: str | None
    subtitle: str | None
    providerId: str | None
    mode: Literal["chat", "announcement"] | None
    muted: bool
    notifyTier: Literal["all", "mentions", "updates", "mute"]
    muteUntil: Instant | None
    muteChoice: MuteChoice
    past: bool
    lastMessageAt: Instant | None
    eventDates: NotRequired[EventDateSpan]
    lastMessage: str | None
    lastMessageMine: bool
    mentionSpans: NotRequired[list[MentionSpan]]
    photoTiles: list[ThreadPhotoTile]
    unread: int
    needsAction: bool
    swipeLeft: Literal["mute", "delete", "unmute"]
    canBlock: bool
    iBlocked: bool
    offeringId: str | None
    eventId: str | None
    sessionId: str | None
    sessionStartsAt: Instant | None
    sessionEndsAt: Instant | None
    sessionTimezone: str | None
    optionId: str | None
    nextOccurrenceSessionId: str | None
    viewerBookingId: str | None
    viewerRegistrationId: str | None
    dates: NotRequired[list[ThreadDate]]
    pins: NotRequired[list[ThreadPin]]
    pinned: bool


class ThreadDate(TypedDict):
    date: str
    startsAt: IsoInstant | None
    endsAt: IsoInstant | None
    timezone: str
    preview: str | None
    sessionId: str | None
    dayId: str | None
    threadId: str | None


class DatesList(TypedDict):
    dates: list[ThreadDate]


class ThreadPin(TypedDict):
    id: str
    messageId: str | None
    originAt: Instant


class ThreadPhotoTile(TypedDict):
    photoUrl: str | None


class MessageLocation(TypedDict):
    lat: float
    lng: float
    label: str | None


class MessageContact(TypedDict):
    playerId: str | None
    providerId: str | None
    name: str
    slug: str | None
    username: str | None
    viewHref: str | None


class SharedContact(TypedDict):
    playerId: str | None
    providerId: str | None
    name: str


class GroupInsert(TypedDict):
    kind: ThreadKind
    providerId: str
    title: str
    mode: Literal["chat", "announcement"]
    column: str
    value: str


class ThreadSpec(TypedDict):
    kind: ThreadKind
    providerId: str
    title: str
    audience: str
    column: str
    value: str


class SessionThread(TypedDict):
    id: str
    offeringId: str
    providerId: str
    title: str
    audience: str
    startsAt: Instant
    timezone: str


class Message(TypedDict):
    id: str
    sentVia: str | None
    mentionsMe: bool
    mentionSpans: NotRequired[list[MentionSpan]]
    personSpans: NotRequired[list[PersonSpan]]
    isAnnouncement: NotRequired[Literal[True]]
    kind: Literal["system", "text", "location", "contact"]
    body: str
    createdAt: Instant
    mine: bool
    fromCoach: bool
    senderName: str
    senderUsername: str | None
    senderPhotoUrl: str | None
    system: SystemLine | None
    update: MessageUpdate | None
    location: MessageLocation | None
    contact: MessageContact | None
    senderShownAs: Literal["real", "alias"] | None
    senderProfile: ProfileTarget | None


class Person(TypedDict):
    playerId: str
    name: str


class ThreadPeerChild(TypedDict):
    id: str
    name: str
    invitable: bool


class ThreadPeer(TypedDict):
    label: str
    photoUrl: str | None
    shownAs: Literal["real"]
    profile: ProfileTarget | None
    children: NotRequired[list[ThreadPeerChild]]


class ThreadView(TypedDict):
    id: str
    kind: ThreadKind
    title: str
    username: str | None
    subtitle: str | None
    mode: Literal["chat", "announcement"] | None
    muted: bool
    notifyTier: Literal["all", "mentions", "updates", "mute"]
    muteUntil: Instant | None
    muteChoice: MuteChoice
    blocked: bool
    coach: bool
    past: bool
    needsAction: bool
    cantSend: str | None
    replyPrivately: ReplyPrivate | None
    admin: NotRequired[bool]
    people: list[Person]
    bookThemIn: BookThemIn | None
    canBlock: bool
    iBlocked: bool
    pairBlocked: NotRequired[bool]
    canReportGroup: bool
    peer: ThreadPeer | None
    offeringId: str | None
    eventId: str | None
    optionId: str | None
    nextOccurrenceSessionId: str | None
    viewerBookingId: str | None
    viewerRegistrationId: str | None
    dates: list[ThreadDate]
    pins: list[ThreadPin]
    pinned: bool


class Convo(TypedDict):
    id: str
    kind: ThreadKind
    providerId: str | None
    providerUserId: str | None
    coachName: str | None
    title: str
    directUserId: str | None
    pairUsers: tuple[str, str] | None
    offeringId: str | None
    eventId: str | None
    groupId: str | None
    sessionId: str | None
    ownerUserId: str | None
    archivedAt: Instant | None
    mode: Literal["chat", "announcement"] | None


class MemberView(TypedDict):
    id: str
    kind: ThreadKind
    providerId: str | None
    providerUserId: str | None
    coachName: str | None
    title: str
    directUserId: str | None
    pairUsers: tuple[str, str] | None
    offeringId: str | None
    eventId: str | None
    groupId: str | None
    sessionId: str | None
    ownerUserId: str | None
    archivedAt: Instant | None
    mode: Literal["chat", "announcement"] | None
    muted: bool
    notifyTier: Literal["all", "mentions", "updates", "mute"]
    muteUntil: Instant | None
    muteChoice: MuteChoice


type GroupReportAccess = Literal["not_found", "ok", "not_group", "group_admin"]


class Standing(TypedDict):
    clientRows: int
    activeRows: int
    upcoming: bool


class BlockState(TypedDict):
    other: str
    mine: bool
    theirs: bool
    coachBlocked: bool


class BlockPair(TypedDict):
    other: str
    mine: bool
    theirs: bool


class MemberSubject(TypedDict):
    userId: str
    shownAs: ShownAs


class ProfileTarget(TypedDict, total=False):
    type: Literal["provider", "person"]
    slug: str
    playerId: str


class MemberTap(TypedDict, total=False):
    kind: Literal["provider", "student", "alias", "player"]
    slug: str
    playerId: str
    userId: str


class MemberTapEntry(TypedDict):
    profile: ProfileTarget | None
    tap: MemberTap | None


class IdRow(TypedDict):
    id: str


class CountRow(TypedDict):
    n: int


class SentContact(TypedDict):
    id: str
    kind: Literal["update", "system", "text", "location", "contact"]
    body: str
    contactPlayerId: str | None
    contactProviderId: str | None


class MeRow(TypedDict):
    alias: str | None
    showName: bool
    photoUrl: str | None


class MemberEntry(TypedDict):
    mention: str | None
    label: str
    username: str | None
    photoUrl: str | None
    me: bool
    coach: bool
    shownAs: ShownAs
    profile: ProfileTarget | None
    ref: NotRequired[str]
    admin: NotRequired[bool]
    players: NotRequired[list[Person]]


class MemberList(TypedDict):
    members: list[MemberEntry]
    muted: bool
    notifyTier: Literal["all", "mentions", "updates", "mute"]
    muteUntil: Instant | None
    muteChoice: MuteChoice
    showName: bool
    showNameParentWarning: bool
    canLeave: bool
    leaveReason: str | None
    canReportGroup: bool


class ContactTarget(TypedDict, total=False):
    providerId: str
    playerId: str
    userId: str


class Contact(TypedDict):
    label: str
    username: str
    target: ContactTarget
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: PickerRoleLabel | None
    junior: bool


class PublicContact(TypedDict):
    label: str
    username: str
    target: ContactTarget
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: PickerRoleLabel | None
    junior: bool


class ContactList(TypedDict):
    coaches: list[Contact]
    students: list[PublicContact]
    others: list[Contact]


class EventDates(TypedDict):
    startDate: str
    endDate: str


class GroupPresentation(TypedDict):
    subtitles: dict[str, str]
    eventDates: dict[str, EventDates]


class ThreadListOpts(TypedDict, total=False):
    includeArchived: bool


class BlockConvo(TypedDict):
    kind: ThreadKind
    providerId: str | None
    providerUserId: str | None
    directUserId: str | None
    pairUsers: tuple[str, str] | None


class GroupSendBlock(TypedDict):
    message: str
    reason: Literal["announcement", "blocked_pair"]


class Shown(TypedDict):
    mine: bool
    host: bool
    showName: bool
    alias: str | None
    name: str
    username: NotRequired[str | None]
    photoUrl: str | None


type ShownAs = Literal["real", "alias"]


class MessageRow(TypedDict):
    mentionsMe: bool
    id: str
    kind: Literal["update", "system", "text", "location", "contact"]
    body: str
    audience: str | None
    senderUserId: str | None
    sentVia: str | None
    createdAt: Instant
    mine: bool
    host: bool
    showName: bool
    alias: str | None
    name: str | None
    username: str | None
    photoUrl: str | None
    systemKind: Literal["booked", "joined", "connected"] | None
    updateKind: (
        Literal[
            "booking_confirmed",
            "booking_moved",
            "booking_cancelled",
            "invite",
            "payment_remind",
            "payment_sent",
            "payment_received",
            "dispute",
            "refund",
            "waitlist",
            "lesson_moved",
            "court_changed",
            "lesson_cancelled",
            "camp_day_cancelled",
            "camp_day_plan",
        ]
        | None
    )
    updateTitle: str | None
    subjectType: str | None
    subjectId: str | None
    locLat: float | None
    locLng: float | None
    locLabel: str | None
    contactPlayerId: str | None
    contactProviderId: str | None


class UpdateButton(TypedDict):
    label: str
    path: str | None


class UpdateButtons(TypedDict):
    action: UpdateButton | None
    secondAction: UpdateButton | None


class MessageUpdate(TypedDict):
    kind: str
    title: str
    bookingId: str | None
    registrationId: str | None
    paymentId: str | None
    inviteState: InviteState
    inviteKind: InviteKind | None
    action: UpdateButton | None
    secondAction: UpdateButton | None


type InviteState = Literal["cancelled", "expired", "declined", "accepted", "waiting"] | None

type InviteKind = Literal["private", "group", "hitting", "camp", "tournament"]


class ViewerThreadIds(TypedDict):
    bookingBySession: dict[str, str]
    regByEvent: dict[str, str]


class RichLocation(TypedDict, total=False):
    lat: float
    lng: float
    label: str | None


class RichContact(TypedDict, total=False):
    playerId: str
    providerId: str


class RichSend(TypedDict):
    location: NotRequired[RichLocation]
    contact: NotRequired[RichContact]


class BookThemIn(TypedDict):
    players: list[Person]


class ReplyPrivate(TypedDict):
    providerId: str | None
    connected: bool
    coach: str | None


class ThreadLocation(TypedDict):
    id: str
    title: str
    startsAt: IsoInstant
    endsAt: IsoInstant
    timezone: str
    lat: float
    lng: float


class LocationsList(TypedDict):
    locations: list[ThreadLocation]


class CoachView(TypedDict):
    id: str
    kind: ThreadKind
    providerId: str
    providerUserId: str
    coachName: str
    title: str
    directUserId: str | None
    pairUsers: tuple[str, str] | None
    offeringId: str | None
    eventId: str | None
    groupId: str | None
    sessionId: str | None
    ownerUserId: str | None
    archivedAt: Instant | None
    mode: Literal["chat", "announcement"] | None


type MuteChoice = Literal["1h", "8h", "1w", "always"] | None


class RegistrationReminderLine(TypedDict):
    providerId: str
    payerUserId: str
    registrationId: str
    reminderId: str
    title: str
    amountCents: int


class PersonSpan(TypedDict):
    userId: str
    start: int
    length: int
    name: str


class SpanPerson(TypedDict):
    userId: str
    name: str


class SpanPronoun(TypedDict):
    word: str
    userId: str
    name: str


type ReadEntitled = MemberView


class ThreadReportResult(TypedDict):
    reported: Literal[True]
    alreadyReported: bool
    blocked: bool


class ReportPersonResult(TypedDict):
    reported: Literal[True]
    blocked: bool
    alreadyReported: NotRequired[bool]


class EventDateSpan(TypedDict):
    startDate: str
    endDate: str


class ThreadEventAction(TypedDict):
    label: str
    path: str | None


class ThreadEventRecap(TypedDict):
    id: str
    kind: Literal[
        "booking_confirmed",
        "booking_moved",
        "booking_cancelled",
        "invite",
        "payment_remind",
        "payment_sent",
        "payment_received",
        "dispute",
        "refund",
        "waitlist",
        "lesson_moved",
        "court_changed",
        "lesson_cancelled",
        "camp_day_cancelled",
        "camp_day_plan",
    ]
    title: str
    detail: str
    date: str
    action: ThreadEventAction | None
    secondAction: ThreadEventAction | None
    bookingId: str | None
    registrationId: str | None
    inviteState: NotRequired[Literal["cancelled", "expired", "declined", "accepted", "waiting"] | None]
    inviteKind: NotRequired[Literal["private", "group", "hitting", "camp", "tournament"] | None]
    personSpans: NotRequired[list[PersonSpan]]
    paymentId: NotRequired[str | None]


class ThreadEvents(TypedDict):
    todayCount: int
    labels: list[str]
    recap: list[ThreadEventRecap]


class SearchSender(TypedDict):
    label: str
    shownAs: Literal["real", "alias"]
    mine: bool


class SystemLine(TypedDict):
    kind: Literal["booked", "joined", "connected"]


class ThreadSearchHit(TypedDict):
    messageId: str
    text: str
    mentionSpans: NotRequired[list[MentionSpan]]
    sentAt: Instant
    sender: SearchSender


class ThreadSearchPage(TypedDict):
    items: list[ThreadSearchHit]
    next: str | None


type UpdateAudience = Literal["coach", "others"]


class UpdateSubject(TypedDict):
    type: Literal["invite", "session", "booking", "registration", "order", "event_day"]
    id: str


class DirectTarget(TypedDict):
    providerId: str
    familyUserId: str


class UpdateTarget(TypedDict, total=False):
    direct: DirectTarget
    conversationId: str


class PostUpdateInput(TypedDict):
    kind: Literal[
        "booking_confirmed",
        "booking_moved",
        "booking_cancelled",
        "invite",
        "payment_remind",
        "payment_sent",
        "payment_received",
        "dispute",
        "refund",
        "waitlist",
        "lesson_moved",
        "court_changed",
        "lesson_cancelled",
        "camp_day_cancelled",
        "camp_day_plan",
    ]
    eventKey: str
    actor: ChatUpdateActor
    target: UpdateTarget
    params: dict[str, str]
    subject: UpdateSubject
    recipients: NotRequired[Literal["all"] | list[str]]


class PostUpdateResult(TypedDict):
    posted: list[UpdateAudience]
    skipped: Literal["no_thread", "blocked", "no_member"] | None


class RenderedUpdate(TypedDict):
    title: str
    coach: str | None
    others: str | None


class ResolvedThreadRef(TypedDict):
    id: str
    providerUserId: str
    kind: str


class ResolvedRecipients(TypedDict):
    coach: str | None
    others: str | None


class ResolvedThread(TypedDict):
    thread: ResolvedThreadRef | None
    recipientUsers: ResolvedRecipients
    blocked: bool


class BookedBatch(TypedDict):
    kind: str
    bookingIds: list[str]


class HiddenDate(TypedDict):
    hidden: bool


class RestoredDate(TypedDict):
    restored: bool


class GroupEvent(TypedDict):
    id: str
    kind: str
    creatorName: str | None
    title: str
    timezone: str


class GroupEventDay(TypedDict):
    id: str
    startsAt: Instant


class NotifyPayload(TypedDict, total=False):
    tier: Literal["all", "mentions", "updates"]
    mute: Literal["1h", "8h", "1w", "always"]


class NotifyState(TypedDict):
    notifyTier: Literal["all", "mentions", "updates", "mute"]
    muted: bool
    muteUntil: Instant | None
    muteChoice: MuteChoice


class PinnedState(TypedDict):
    pinned: bool


class MutedState(TypedDict):
    muted: bool


class UnreadState(TypedDict):
    unread: bool


class ShowNameState(TypedDict):
    show: bool


class MovedState(TypedDict):
    moved: bool


class GroupReport(TypedDict):
    reported: bool
    alreadyReported: bool


class AnchorRow(TypedDict):
    id: str


class LeftResult(TypedDict):
    left: bool


class ModeResult(TypedDict):
    mode: ChatMode


class SuccessorResult(TypedDict):
    archived: bool
    owner: str | None


class BlockResult(TypedDict):
    blocked: bool


class StartResult(TypedDict):
    threadId: str


@dataclass
class SendSpec:
    t: Db
    convo: Convo
    actor: Actor
    conversation_id: str
    msg_id: str
    kind: Literal["contact", "location", "text"]
    body: str
    host: bool
    me: MeRow
    loc: MessageLocation | None
    contact: SharedContact | None
    mentioned: list[str]
