from __future__ import annotations

from datetime import datetime
from typing import Literal, NotRequired, TypedDict

from app.core.clock import Instant

type Skill = Literal["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]


class Viewer(TypedDict):
    userId: str
    providerId: NotRequired[str | None]


class LessonPayment(TypedDict):
    status: str
    text: str
    paidState: Literal["paid", "reported", "not_paid"]
    seenCents: NotRequired[int]
    gotItCents: NotRequired[int]


class RosterLine(TypedDict):
    bookingId: str
    playerId: str
    name: str
    guardianName: str | None
    attendance: str
    payment: LessonPayment
    photoUrl: str | None


class LessonCourt(TypedDict):
    name: str | None
    status: str


class LessonWhenTexts(TypedDict):
    dateText: str
    weekdayText: str
    timeText: str


class LessonSession(TypedDict):
    id: str
    offeringId: str
    kind: str
    title: str
    startsAt: Instant
    endsAt: Instant
    timeZone: str
    dateText: str
    weekdayText: str
    timeText: str
    court: LessonCourt


class LessonParticipant(TypedDict):
    bookingId: str
    playerId: str
    name: str
    guardianName: str | None
    attendance: Literal["confirmed", "no_show", "attended"]
    payment: LessonPayment
    photoUrl: str | None


class LessonRadarRow(TypedDict):
    skill: Skill
    label: str
    tier: int | None
    tierLabel: str


class LessonView(TypedDict):
    role: Literal["coach", "learner"]
    mayEdit: bool
    progressAvailable: bool
    session: LessonSession
    participant: LessonParticipant
    workedOn: NotRequired[FocusView]
    radar: NotRequired[list[LessonRadarRow]]
    note: NotRequired[str | None]
    noteMax: NotRequired[float]
    levels: NotRequired[Progress]
    playerTags: NotRequired[list[Skill]]
    roster: NotRequired[list[RosterLine]]


class LessonRow(TypedDict):
    sessionId: str
    offeringId: str
    providerId: str
    providerUserId: str
    kind: str
    title: str
    timezone: str
    startsAt: datetime
    endsAt: datetime
    status: str
    courtStatus: str
    courtName: str | None
    bookingId: str
    bookingStatus: Literal["confirmed", "no_show", "attended"]
    paymentStatus: str
    payMethod: str | None
    sentMethod: str | None
    sentAt: datetime | None
    openCents: int
    sentCents: int
    playerId: str
    playerName: str
    playerUserId: str | None
    guardianUserId: str | None
    guardianName: str | None
    contactUserId: str | None
    removed: bool


class RosterRow(TypedDict):
    bookingId: str
    playerId: str
    name: str
    guardianName: str | None
    attendance: str
    paymentStatus: str
    payMethod: str | None
    sentMethod: str | None
    sentAt: datetime | None
    openCents: int
    sentCents: int
    photoUrl: str | None


class PlayerContact(TypedDict):
    userId: str | None
    guardianUserId: str | None
    removed: bool


class HistoryLessonRow(TypedDict):
    sessionId: str
    playerId: str
    title: str
    kind: str
    startsAt: datetime
    endsAt: datetime
    timezone: str
    paymentStatus: str
    payMethod: str | None
    hasRecap: bool
    recapNote: str | None
    photoUrl: str | None


class HistoryRow(TypedDict):
    sessionId: str
    playerId: str
    title: str
    kind: str
    dateText: str
    weekdayText: str
    timeText: str
    paymentText: str
    hasRecap: bool
    workedOnText: str | None
    recapPreview: str | None
    photoUrl: str | None


class FocusView(TypedDict):
    skills: list[Skill]
    text: str | None


class EditableFocus(TypedDict):
    canEdit: bool
    skills: list[Skill]
    text: str | None


class OfferingFocus(FocusView):
    offeringId: str
    updatedLessons: int


class DayPlan(TypedDict):
    date: str
    skills: list[Skill]


class SavedDayPlan(FocusView):
    dayId: str


class SetBy(TypedDict):
    name: str


class ProgressAxis(TypedDict):
    skill: Skill
    label: str
    tier: int | None
    tierLabel: str
    setBy: SetBy | None
    setAt: Instant | None
    setByText: str | None
    lessons: int
    lessonsText: str


class ProgressSummary(TypedDict):
    strongest: str
    needsWork: str


class ProgressTier(TypedDict):
    tier: int
    label: str


class Progress(TypedDict):
    title: str
    summary: ProgressSummary | None
    axes: list[ProgressAxis]
    tiers: list[ProgressTier]
    canSetLevel: bool
