from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, NotRequired, TypedDict

from typing_extensions import ReadOnly

from app.core.clock import Instant, IsoInstant
from app.core.errors import AppError
from app.domains.connections.types import FollowCounts
from app.shared.types import RatingSource, RatingSystem


class AuthSession(TypedDict):
    token: str
    refreshToken: str
    expiresAt: IsoInstant


type SessionKind = Literal["web", "app"]


class SignOutProof(TypedDict):
    proof: str
    expiresAt: IsoInstant


class TokenAuth(TypedDict):
    actor: Actor
    kind: SessionKind
    authSessionKey: str


class Identity(TypedDict):
    id: str
    email: NotRequired[str | None]
    phone: NotRequired[str | None]
    name: NotRequired[str | None]
    phoneConfirmed: NotRequired[bool]


type NextStep = Literal["setPassword", "setup", "done"]


class Actor(TypedDict):
    userId: str
    resettingPassword: NotRequired[bool]
    hasPassword: bool
    email: str | None
    phone: str | None
    displayName: str
    username: str
    isAdmin: bool
    adultConfirmed: bool
    onboarded: bool
    setupOpen: bool
    setupData: dict
    playerId: str
    providerId: str | None
    phoneVerified: bool
    next: NextStep
    needsRatingOrTier: bool
    canSkipLevel: bool


type FindVisibility = Literal["none", "everyone", "connections"]


class EmailNotifications(TypedDict):
    available: bool
    on: bool
    hint: str | None


class AccountDetails(TypedDict):
    timezone: str | None
    emailNotifications: EmailNotifications
    displayName: str
    email: str | None
    phone: str | None
    phoneText: str | None
    phoneVerified: bool
    phoneVerifiedAt: Instant | None
    notifyEmail: bool
    notifySms: bool
    notifyPush: bool
    username: str
    findVisibility: FindVisibility
    showNameInNewGroups: bool
    city: str | None
    aboutMe: str | None
    photoUrl: str | None
    playerId: str | None


type CodePurpose = Literal["signIn", "resetPassword", "signUp"]


class Started(TypedDict):
    phone: str
    phoneText: str
    step: Literal["code", "password"]
    code: CodeSent | None


class SignedIn(TypedDict):
    session: AuthSession
    next: NextStep
    actor: Actor


class Device(TypedDict):
    client: NotRequired[Literal["web", "app"]]
    userAgent: NotRequired[str | None]


type Intent = Literal["signIn", "resetPassword", "signUp"]


class MintedCompletion(TypedDict):
    completionToken: str
    expiresAt: Instant


class ReadCompletion(TypedDict):
    phone: str
    nonce: str


class AccountRow(TypedDict):
    id: str
    hasPassword: bool


type IntentVerified = MintedCompletion | SignedIn


class CodeSent(TypedDict):
    phone: str
    phoneText: str
    expiresAt: Instant
    resendAt: Instant
    attemptsLeft: int


class ApiSession(TypedDict):
    token: str
    refreshToken: str
    expiresAt: Instant


class SignInStep(TypedDict):
    session: ApiSession | None
    next: NextStep


class RefreshStep(TypedDict):
    session: ApiSession | None


class SignUpToken(TypedDict):
    completionToken: str
    expiresAt: Instant


class ProofOfSignOut(TypedDict):
    signOutProof: SignOutProof | None


class MintProofData(TypedDict):
    sessionId: str | None
    userId: str
    authKind: str | None
    registration: str | None


class PresentedSession(TypedDict):
    id: str
    userId: str
    kind: SessionKind
    resettingPassword: bool


class PresentedAccessRow(TypedDict):
    id: str
    userId: str
    revoked: bool


class RotatedApiSession(TypedDict):
    token: str
    refreshToken: str
    expiresAt: str


class RotatedSession(TypedDict):
    userId: str
    session: RotatedApiSession


class RefreshedSession(TypedDict):
    session: RotatedApiSession


@dataclass
class RefreshParts:
    id: str
    secret: str


class PasswordCheck(TypedDict):
    ok: bool
    left: int


class SetPasswordDone(TypedDict):
    next: NextStep
    actor: Actor


class MeTab(TypedDict):
    key: str
    label: str
    path: str
    badge: NotRequired[int | None]


class ChatBadge(TypedDict):
    unread: int
    todo: int
    total: int


class IconCounts(TypedDict):
    todo: int
    chat: int
    total: int


class AppLayout(TypedDict):
    tabs: list[MeTab]
    add: list[MeTab]
    iconCount: int
    chatBadge: ChatBadge


class ProviderFlags(TypedDict):
    coaching: bool
    hitting: bool


class SessionAccount(Actor):
    phoneText: str | None
    tabs: list[MeTab]
    add: list[MeTab]
    iconCount: int
    chatBadge: ChatBadge


class UsernameSuggestion(TypedDict):
    username: str


class ProofError(TypedDict):
    error: AppError


class PasswordUserRow(TypedDict):
    hash: str | None
    phone: str | None
    verified: bool


class PasswordNext(TypedDict):
    next: NextStep


class ProofIssued(TypedDict):
    proof: str
    expiresAt: Instant


class PasswordChanged(TypedDict):
    changed: bool
    signedOutOtherDevices: int


class PasswordCodeSent(TypedDict):
    phoneText: str
    expiresAt: Instant
    resendAt: Instant
    attemptsLeft: int


class PhoneSwapped(TypedDict):
    actor: Actor
    phone: str
    phoneText: str | None


class SessionProof(TypedDict):
    live: bool
    proofAt: Instant | None


class PhoneCodeSent(TypedDict):
    phone: str
    phoneText: str
    expiresAt: Instant
    resendAt: Instant
    attemptsLeft: int


class IssueBase(TypedDict):
    sessionId: str
    reauth: str
    proofAt: Instant | None
    stamp: str | None


class IssuedChallenge(TypedDict):
    expiresAt: Instant
    resendAt: Instant
    sendCode: str | None


class ChallengeRow(TypedDict):
    sessionId: str
    fromPhone: str | None
    newPhone: str
    reauth: str
    proofAt: Instant | None
    stamp: str | None
    codeHash: str | None
    deliverable: bool
    expiresAt: Instant
    resendAt: Instant
    attempts: int


class SwappedFlag(TypedDict):
    swapped: str


class AccountDeleted(TypedDict):
    deleted: bool


class DeleteBlockerRow(TypedDict):
    id: str
    title: str
    detail: str
    path: str


class DeleteBlockers(TypedDict):
    toCancel: list[DeleteBlockerRow]
    toSettle: list[DeleteBlockerRow]
    canDelete: bool
    children: list[str]


class Player(TypedDict):
    id: str
    userId: str | None
    guardianUserId: str | None
    displayName: str
    birthDate: str | None
    birthYear: int | None
    gender: Literal["male", "female", "nonbinary"] | None
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"] | None


class Rating(TypedDict):
    system: RatingSystem
    value: float
    source: RatingSource


class JuniorGuardian(TypedDict):
    userId: str
    displayName: str


class ConsentRow(TypedDict):
    attestedAt: Instant | None
    verifiedAt: Instant | None


class BirthDateSource(TypedDict):
    birthDate: str | None
    birthYear: int | None


type LevelKey = Literal["utrSingles", "utrDoubles", "ntrp", "wtn", "utrProfileId", "tier"]

type RatingKey = Literal["utrSingles", "utrDoubles", "ntrp", "wtn"]

type ProfileKey = Literal["utrProfileId", "tier"]


class RatingColumns(TypedDict, total=False):
    utrSingles: ReadOnly[float | None]
    utrDoubles: ReadOnly[float | None]
    ntrp: ReadOnly[float | None]
    wtn: ReadOnly[float | None]
    utrProfileId: ReadOnly[str | None]
    tier: ReadOnly[str | None]


class LevelPatch(TypedDict, total=False):
    utrSingles: float | None
    utrDoubles: float | None
    ntrp: float | None
    wtn: float | None
    utrProfileId: str | None
    tier: str | None


class ResolveOpts(TypedDict):
    junior: bool
    required: bool


class FamilyPlayer(Player):
    age: int | None
    ratings: list[Rating]
    needsRatingOrTier: bool
    photoUrl: str | None
    upcomingCount: int
    settling: bool
    openRequests: list[OpenRequest]
    coaches: list[ChildCoach]


class OpenRequest(TypedDict):
    coachName: str
    providerId: str


class ChildCoach(TypedDict):
    providerId: str
    name: str


class TierOption(TypedDict):
    value: str
    label: str
    juniorsOnly: bool


class VisibilitySwitch(TypedDict):
    key: str
    visible: bool
    note: str | None


class VisibilitySettings(TypedDict):
    switches: list[VisibilitySwitch]


class MeShare(TypedDict):
    url: str
    text: str


class ShareTextInvite(TypedDict):
    id: str
    name: str | None
    phone: str | None
    email: str | None
    phoneText: str | None
    sentAt: Instant | None
    status: Literal["sent", "notSent"]


class ShareTextList(TypedDict):
    invites: list[ShareTextInvite]


class ShareTextSent(TypedDict):
    shareTextId: str
    phoneText: str | None
    texted: int


class ShareTextResent(TypedDict):
    texted: int


class PublicCoach(TypedDict):
    headline: str | None
    bio: str | None
    slug: str


class PublicPerson(TypedDict):
    name: str
    username: str | None
    photoUrl: str | None
    role: str
    roleLabel: str
    city: str | None
    aboutMe: str | None
    ratingText: str | None
    coach: PublicCoach | None


class LevelText(TypedDict):
    utrSingles: float | None
    ntrp: float | None
    wtn: float | None
    tier: str | None


class OwnLevel(LevelText):
    name: str


class KidRow(LevelText):
    id: str
    name: str
    photoUrl: str | None


class ProviderRow(TypedDict):
    slug: str
    coaching: bool
    hitting: bool
    gapMinutes: int | None
    cancelWindowHours: float | None
    lateCancelFeePct: float | None
    students: int


class CourtNameRow(TypedDict):
    name: str


class MeRow(TypedDict):
    key: str
    title: str
    detail: str | None
    path: str | None
    action: str | None
    photoUrl: NotRequired[str | None]
    share: NotRequired[MeShare]


class MeGroup(TypedDict):
    key: str
    title: str
    rows: list[MeRow]


class MeSetup(TypedDict):
    step: str


class MePage(TypedDict):
    groups: list[MeGroup]
    setup: MeSetup | None
    follow: NotRequired[FollowCounts]


class ReaderName(TypedDict):
    name: str
    username: str | None
    showUsername: bool


Visibility = Literal["everyone", "connections", "none"]


class Privacy(TypedDict):
    findByName: Visibility
    findByUsername: Visibility
    findByPhone: Visibility
    findByEmail: Visibility
    hasJunior: bool
    juniorNames: list[str]
