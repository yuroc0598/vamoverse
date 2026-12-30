from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.domains.accounts.types import Rating

if TYPE_CHECKING:
    from app.domains.availability.types import OpenSlot
    from app.domains.schedule.types import SessionView
from app.domains.coaches.types import PublicProvider
from app.domains.connections.types import ConnectionState
from app.domains.packages.types import Package
from app.domains.students.types import PairBlockState


class FoundProvider(TypedDict):
    id: str
    slug: str
    name: str
    headline: str | None
    homeArea: str | None
    offersCoaching: bool
    offersHitting: bool
    ratePrivateCents: int | None
    rateHittingCents: int | None
    safetyVerified: bool
    ownNtrp: float | None
    ownUtr: float | None
    ratings: list[Rating]
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None
    nextOpening: Instant | None
    openSessions: int


type PlayerRole = Literal["coach", "player", "hitter", "both"]


class PlayerTarget(TypedDict):
    kind: Literal["provider", "adult"]
    slug: str | None
    userId: str | None
    href: str


class PlayerSearchOptions(TypedDict):
    adultOnly: NotRequired[bool]
    role: NotRequired[Literal["coach", "player", "hitter"]]
    level: NotRequired[Literal["low", "high", "mine"]]
    levelScale: NotRequired[Literal["ntrp", "utr"]]
    levelValue: NotRequired[float]
    area: NotRequired[str]
    nearMiles: NotRequired[int]
    limit: NotRequired[int]


class SearchedKid(TypedDict):
    playerId: str
    name: str
    age: int | None


class KidRow(SearchedKid):
    guardian: str


class PersonSearchRow(TypedDict):
    userId: str
    playerId: str | None
    providerId: str | None
    slug: str | None
    name: str
    username: str | None
    photoUrl: str | None
    offersCoaching: bool | None
    offersHitting: bool | None
    city: str | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: str | None
    age: int | None


class SearchedPerson(TypedDict):
    target: PlayerTarget
    userId: str
    playerId: str | None
    providerId: str | None
    slug: str | None
    name: str
    username: str | None
    photoUrl: str | None
    role: PlayerRole
    roleLabel: str
    city: str | None
    area: str | None
    ntrp: float | None
    utr: float | None
    pickerRole: str | None
    ratingText: str | None
    connection: ConnectionState
    isStudent: bool
    kids: list[SearchedKid]
    showUsername: NotRequired[bool]


class ProfileFollow(TypedDict):
    following: bool
    followedBy: bool
    connected: bool


class PersonInvitePlayer(TypedDict):
    playerId: str
    name: str


class PersonInvite(TypedDict):
    players: list[PersonInvitePlayer]


class PersonChild(TypedDict):
    playerId: str
    name: str
    photoUrl: str | None
    line: str


class ProfileFollowCounts(TypedDict):
    following: int
    followers: int


class LevelBasis(TypedDict):
    scale: Literal["ntrp", "utr", "wtn"]
    value: float


class PeoplePage(TypedDict):
    results: list[SearchedPerson]
    nextCursor: str | None
    phone: str | None
    levelBasis: LevelBasis | None
    nearApplied: NotRequired[bool]
    nearCity: NotRequired[str | None]


class PlayerProfile(TypedDict):
    target: PlayerTarget
    userId: str
    name: str
    username: str
    photoUrl: str | None
    role: PlayerRole
    roleLabel: str
    city: str | None
    aboutMe: str | None
    ratingText: str | None
    childCount: int | None
    invite: PersonInvite | None
    children: list[PersonChild] | None
    connection: ConnectionState
    blocked: PairBlockState
    follow: ProfileFollow
    followCounts: ProfileFollowCounts | None


class CoachPage(TypedDict):
    provider: PublicProvider
    userId: str
    follow: ProfileFollow | None
    roleLabel: str
    courts: list[PageCourt]
    prices: list[PagePrice]
    openTimes: list[CoachOpenDay]
    groups: list[PageGroup]
    camps: list[CampCard]
    classesShown: bool
    packs: list[Package]
    ask: AskLink | None


class CardTarget(TypedDict):
    kind: Literal["session", "event", "openTime"]
    id: str


class EnrolledPlayer(TypedDict):
    playerId: str
    name: str


class InvitedPlayer(TypedDict):
    playerId: str
    name: str
    bookingId: str | None
    registrationId: str | None
    inviteLink: str
    holdUntil: Instant | None
    holdText: str


class OfferedPlayer(TypedDict):
    playerId: str
    name: str
    bookingId: str | None
    registrationId: str | None
    heldUntil: Instant


class CardBase(TypedDict):
    kind: str
    sessionId: str | None
    eventId: str | None
    slotToken: str | None
    title: str
    providerName: str
    placeText: str | None
    whenText: str
    booked: bool
    levelText: str | None
    kidsOnly: bool
    spotsText: str | None
    priceText: str
    needsOk: str | None
    link: str
    startsAt: Instant | None
    scheduleText: str | None
    waitlistPosition: int | None


class GroupedDate(TypedDict):
    sessionId: str
    startsAt: datetime
    card: CardBase
    capacity: int | None
    spotsLeft: int | None
    availability: str
    amountCents: int | None
    endsAt: datetime | None
    timezone: str
    rangeText: str | None
    target: CardTarget


class SlotRow(TypedDict):
    providerId: str
    providerSlug: str
    providerName: str
    role: Literal["private", "hitting"]
    slot: OpenSlot
    placeText: str | None
    priceCents: int
    minutes: int
    timezone: str


class RawCard(TypedDict):
    card: CardBase
    at: int | None
    kind: str
    lessonKind: str | None
    capacity: int | None
    spotsLeft: int | None
    availability: str
    dayCount: int | None
    amountCents: int | None
    amountIsFrom: bool
    target: CardTarget
    endsAt: datetime | None
    timezone: str
    rangeText: str | None
    providerId: str | None
    offeringId: str | None
    hostSlug: str | None
    scheduleEntries: NotRequired[list[GroupedDate]]


class UsableSession(TypedDict):
    s: SessionView
    needsOk: bool


class CoachRow(TypedDict):
    providerId: str
    slug: str
    name: str
    photoUrl: str | None


class CityDistances(TypedDict):
    keys: list[str]
    miles: list[float]


class FindCard(TypedDict):
    kind: Literal["session", "camp", "tournament", "openTime"]
    sessionId: str | None
    eventId: str | None
    slotToken: str | None
    title: str
    providerName: str
    placeText: str | None
    whenText: str
    booked: bool
    enrolled: list[EnrolledPlayer]
    offeredPlayers: list[OfferedPlayer]
    invited: bool
    invitedPlayers: list[InvitedPlayer]
    levelText: str | None
    kidsOnly: bool
    spotsText: str | None
    priceText: str
    needsOk: str | None
    link: str
    lessonKind: str | None
    typeText: str
    providerSlug: str | None
    providerPhotoUrl: str | None
    startsAt: Instant | None
    endsAt: Instant | None
    timezone: str
    rangeText: str | None
    occurrenceText: str | None
    scheduleText: str | None
    waitlistPosition: int | None
    capacity: int | None
    spotsLeft: int | None
    availability: Literal["open", "waitlist"]
    weekly: bool
    recurrence: str | None
    dayCount: int | None
    amountCents: int | None
    amountIsFrom: bool
    target: CardTarget


class FoundPerson(TypedDict):
    providerId: str
    slug: str
    target: PlayerTarget
    name: str
    photoUrl: str | None
    roleLabel: str
    rating: str | None
    area: str | None
    fromText: str | None
    nextOpenAt: Instant | None
    nextOpenText: str | None


class YourCoach(TypedDict):
    providerId: str
    slug: str
    name: str
    photoUrl: str | None


class FindLevel(TypedDict):
    forName: str
    text: str | None


class FindResult(TypedDict):
    level: FindLevel | None
    yourCoaches: list[YourCoach]
    people: list[FoundPerson]
    sessions: list[FindCard]
    nextCursor: str | None


class PageCourt(TypedDict):
    id: str
    name: str
    address: str | None


class PagePrice(TypedDict):
    label: str
    priceText: str
    durationMinutes: int | None


class DaySlot(TypedDict):
    sessionId: str
    timeText: str
    title: str
    priceText: str
    spotsLeft: int
    bookLabel: str


class CoachOpenDay(TypedDict):
    date: str
    label: str
    slots: list[DaySlot]


class PageGroup(TypedDict):
    offeringId: str
    title: str
    subtitle: str
    levelText: str | None
    priceText: str
    durationMinutes: int
    nextSessionId: str | None
    placeText: str | None
    booked: bool
    enrolled: list[EnrolledPlayer]
    offeredPlayers: list[OfferedPlayer]
    invited: bool
    invitedPlayers: list[InvitedPlayer]
    waitlistPosition: int | None


class CampCard(TypedDict):
    kind: Literal["camp", "tournament"]
    sessionId: None
    eventId: str | None
    title: str
    providerName: str
    whenText: str
    booked: bool
    enrolled: list[EnrolledPlayer]
    offeredPlayers: list[OfferedPlayer]
    invited: bool
    invitedPlayers: list[InvitedPlayer]
    levelText: str | None
    kidsOnly: bool
    spotsText: str | None
    priceText: str
    needsOk: str | None
    link: str
    startsAt: None


class AskLink(TypedDict):
    providerId: str
