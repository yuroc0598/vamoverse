from __future__ import annotations

from typing import Literal, TypedDict

type CalendarKind = Literal["hitting", "lesson", "camp", "group_lesson", "tournament", "booking"]


class ContactRow(TypedDict):
    name: str
    email: str | None
    phone: str | None


class CardQuote(TypedDict):
    amountCents: int
    processingFeeCents: int
    totalCents: int


type ChatUpdateActor = Literal["family", "coach", "system"]

type RatingSystem = Literal["ntrp", "wtn", "utr_singles", "utr_doubles"]

type RatingSource = Literal["utr_profile_linked", "self_reported"]

type PayMethod = Literal["card", "venmo", "zelle", "cash"]

type DirectMethod = Literal["venmo", "zelle", "cash"]

type SentMethod = Literal["venmo", "zelle"]
