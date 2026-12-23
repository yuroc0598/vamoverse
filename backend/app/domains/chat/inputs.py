from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal

from pydantic import model_validator

from app.core import text
from app.core.issues import Issue, refuse_all
from app.core.schemas import Input, Items, Num, Opt, RuledInput, StrictInput, Text, Yes, blank_to_none, maximum, minimum, pattern, refuse, trim, whole

THREAD_SEARCH_MAX = 50

THREAD_SEARCH_QUERY_MAX = 80

MEMBER_REF_PATTERN = r"\A[A-Za-z0-9_-]{22}\Z"


class ThreadInput(Input):
    thread_id: str


class ReadInput(Input):
    thread_id: str
    chat_boundary: Any = None


class BoundaryInput(Input):
    chat_boundary: Any = None


class MembersInput(Input):
    thread_id: str
    mention_picker: Opt[Yes] = None
    chat_boundary: Any = None


class ThreadDateInput(Input):
    thread_id: str
    date: str


class SendLocation(StrictInput):
    lat: Annotated[float, Num()]
    lng: Annotated[float, Num()]
    label: Opt[Annotated[str, Text(trim, minimum(1), maximum(120))]] = None


class SendContact(StrictInput):
    player_id: Opt[str] = None
    provider_id: Opt[str] = None


class SendInput(RuledInput):
    thread_id: str
    body: Opt[Annotated[str, Text(trim, maximum(4000))]] = None
    mentions: Opt[Annotated[list[str], Items(maximum(20))]] = None
    mention_spans: Any = None
    chat_boundary: Any = None
    location: Opt[SendLocation] = None
    contact: Opt[SendContact] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        if data.get("location") is not None and data.get("contact") is not None:
            return [Issue("Send text, a location, or a contact — not more than one.")]
        if data.get("location") is None and data.get("contact") is None and not text.trim(data.get("body") or ""):
            return [Issue("Write a message, or share a location or a contact.", ("body",))]
        return []


START_CHOICE = ("playerId", "offeringId", "providerId", "eventId", "registrationId", "groupId", "userId", "sessionId")


class StartInput(Input):
    booking_id: Any = None
    player_id: Any = None
    offering_id: Any = None
    provider_id: Any = None
    event_id: Any = None
    registration_id: Any = None
    group_id: Any = None
    user_id: Any = None
    session_id: Any = None

    @model_validator(mode="before")
    @classmethod
    def _union(cls, values: Any) -> Any:
        if not isinstance(values, dict):
            return values
        if "bookingId" in values:
            booking = values["bookingId"]
            if isinstance(booking, str) and 1 <= text.code_points(booking) <= 128:
                if any(key != "bookingId" for key in values):
                    refuse()
                return values
            if isinstance(booking, str):
                unknown = [Issue()] if any(key != "bookingId" for key in values) else []
                refuse_all([Issue(None, ("bookingId",)), *unknown])
            refuse()
        for name in START_CHOICE:
            if name in values and not isinstance(values[name], str):
                refuse()
        if sum(1 for name in START_CHOICE if values.get(name)) != 1:
            refuse("Choose who to message")
        return values


class SearchInput(Input):
    q: Annotated[str, Text(trim, minimum(1), maximum(80))]


class NewGroupInput(Input):
    request_id: Annotated[str, Text(trim, minimum(1), maximum(128))]
    name: Annotated[str, Text(trim, minimum(1), maximum(60))]
    user_ids: Annotated[list[Annotated[str, Text(minimum(1), maximum(128))]], Items(minimum(1), maximum(99))]
    chat_boundary: Any = None


class AddGroupMembersInput(Input):
    thread_id: Annotated[str, Text(maximum(64))]
    user_ids: Annotated[list[Annotated[str, Text(minimum(1), maximum(128))]], Items(minimum(1), maximum(99))]
    chat_boundary: Any = None


class RemoveGroupMemberInput(Input):
    thread_id: Annotated[str, Text(maximum(64))]
    member_ref: Annotated[str, Text(pattern(MEMBER_REF_PATTERN))]
    chat_boundary: Any = None


class RenameGroupInput(Input):
    thread_id: Annotated[str, Text(maximum(64))]
    name: Annotated[str, Text(trim, minimum(1), maximum(60))]
    chat_boundary: Any = None


class MuteInput(Input):
    thread_id: str
    muted: bool


class NotifyInput(Input):
    thread_id: str
    tier: Opt[Literal["all", "mentions", "updates"]] = None
    mute: Opt[Literal["1h", "8h", "1w", "always"]] = None

    @model_validator(mode="after")
    def _either(self) -> NotifyInput:
        if bool(self.tier) == bool(self.mute):
            refuse("Send either tier or mute.")
        return self


class MarkUnreadInput(Input):
    thread_id: str
    unread: bool


class MoveThreadPinInput(Input):
    thread_id: str
    before_thread_id: str | None


class SetShowNameInput(Input):
    thread_id: str
    show: bool


class SetModeInput(Input):
    thread_id: str
    mode: Literal["chat", "announcement"]
    chat_boundary: Any = None


class LeaveInput(Input):
    thread_id: str
    chat_boundary: Any = None


class BlockInput(Input):
    thread_id: str


class ReportInput(Input):
    thread_id: str
    reason: Opt[Annotated[str, Text(trim, maximum(500))]] = None
    evidence_message_ids: Opt[list[str]] = None


class ReportGroupInput(StrictInput):
    thread_id: str
    reason: Literal["spam", "harassment", "other"]


class GroupRecordsInput(Input):
    thread_id: str
    which: Literal["pins", "announcements"]
    after: Annotated[str | None, Text(maximum(120))] = None
    limit: Opt[Annotated[int, Num(whole, minimum(1), maximum(50))]] = None


class GroupPlaceInput(StrictInput):
    name: Annotated[str, Text(trim, minimum(1), maximum(120))]
    note: Annotated[str | None, Text(trim, maximum(500), blank_to_none)]


class UpdateGroupDetailsInput(StrictInput):
    thread_id: str
    time: Annotated[str, Text(trim, minimum(1), maximum(120))]
    place: GroupPlaceInput
    description: Annotated[str | None, Text(trim, maximum(4000), blank_to_none)]
    plan: Annotated[str | None, Text(trim, maximum(2000), blank_to_none)]


class AnnounceInput(Input):
    thread_id: str
    body: Annotated[str, Text(trim, minimum(1), maximum(4000))]
    chat_boundary: Any = None


class PinInput(Input):
    thread_id: str
    message_id: str


class UnpinInput(Input):
    thread_id: str
    pin_id: str


class ReadAroundInput(Input):
    thread_id: str
    message_id: str
    before: Opt[Annotated[int, Num(whole, minimum(0), maximum(100))]] = None
    after: Opt[Annotated[int, Num(whole, minimum(0), maximum(100))]] = None
    chat_boundary: Any = None


class SearchThreadInput(Input):
    thread_id: str
    q: Annotated[str, Text(trim, minimum(1), maximum(THREAD_SEARCH_QUERY_MAX))]
    after: Annotated[str | None, Text(maximum(120))] = None
    limit: Opt[Annotated[int, Num(whole, minimum(1), maximum(THREAD_SEARCH_MAX))]] = None
    chat_boundary: Any = None


class OpenSearchHitInput(Input):
    thread_id: str
    message_id: str
    before: Opt[Annotated[int, Num(whole, minimum(0), maximum(100))]] = None
    after: Opt[Annotated[int, Num(whole, minimum(0), maximum(100))]] = None
    chat_boundary: Any = None
