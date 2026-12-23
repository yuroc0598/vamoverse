from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints

from app.core.bodies import Body
from app.domains.connector.mcp.tools.coach_schemas import (
    ABSENT,
    IsoDate,
    ObjectSchema,
    checked_int,
    max_items,
    max_length,
    min_length,
)

ThreadId = Annotated[str, min_length(1), max_length(128)]
TrimmedBody = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
Mentions = Annotated[list[str], max_items(20)]
PayMethod = Literal["card", "venmo", "zelle", "cash"]
RequestId = Annotated[str, min_length(8), max_length(64)]
PlayerId = Annotated[str, min_length(1), max_length(128)]


class Lessons(Body):
    scope: Literal["upcoming", "past"] = "upcoming"


class PlayerOpenSlots(Body):
    slug: Annotated[str, min_length(1), max_length(120)]
    role: Literal["private", "hitting"] = ABSENT
    from_date: IsoDate = Field(default=ABSENT, alias="from")
    days: Annotated[Any, checked_int(1, 42)] = 42


class BookSlot(Body):
    slot_token: Annotated[str, StringConstraints(min_length=20, max_length=1200)]
    method: PayMethod | None = ABSENT
    use_credit: bool = False
    request_id: RequestId = ABSENT


class BookSession(Body):
    session_id: Annotated[str, min_length(1), max_length(128)]
    method: PayMethod | None = ABSENT
    use_credit: bool = False
    request_id: RequestId = ABSENT


class Empty(Body):
    pass


class MessageStart(Body):
    provider_id: Annotated[str, min_length(1), max_length(128)]


class MessageDraft(Body):
    thread_id: ThreadId
    body: TrimmedBody
    mentions: Mentions = ABSENT
    mention_spans: Any = ABSENT


class MessageSend(Body):
    thread_id: ThreadId
    body: TrimmedBody
    draft_token: Annotated[str, min_length(1), max_length(2000)]
    mentions: Mentions = ABSENT
    mention_spans: Any = ABSENT


class CancelBooking(Body):
    booking_id: Annotated[str, min_length(1), max_length(128)]


lessons_input = ObjectSchema(Lessons)
open_slots_input = ObjectSchema(PlayerOpenSlots)
book_slot_input = ObjectSchema(BookSlot)
book_session_input = ObjectSchema(BookSession)
empty_input = ObjectSchema(Empty)
message_start_input = ObjectSchema(MessageStart)
message_draft_input = ObjectSchema(MessageDraft)
message_send_input = ObjectSchema(MessageSend)
cancel_booking_input = ObjectSchema(CancelBooking)
