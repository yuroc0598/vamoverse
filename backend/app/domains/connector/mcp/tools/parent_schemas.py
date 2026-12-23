from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import Refusal
from app.domains.connector.mcp.tools.coach_schemas import (
    ABSENT,
    ObjectSchema,
    max_items,
    max_length,
    min_length,
)

PayMethod = Literal["card", "venmo", "zelle", "cash"]
RequestId = Annotated[str, min_length(8), max_length(64)]
PlayerId = Annotated[str, min_length(1), max_length(128)]


class Lessons(Body):
    scope: Literal["upcoming", "past"] = "upcoming"


class Empty(Body):
    pass


class BookForChild(Body):
    player_id: PlayerId
    slot_token: Annotated[str, StringConstraints(min_length=20, max_length=1200)] = ABSENT
    session_id: Annotated[str, StringConstraints(min_length=1, max_length=128)] = ABSENT
    method: PayMethod | None = ABSENT
    use_credit: bool = False
    request_id: RequestId = ABSENT

    @model_validator(mode="after")
    def _exactly_one(self) -> BookForChild:
        slot = self.slot_token is not ABSENT and bool(self.slot_token)
        session = self.session_id is not ABSENT and bool(self.session_id)
        if slot == session:
            raise Refusal("Book with exactly one of slotToken (open time) or sessionId (listed session).")
        return self


class CancelForChild(Body):
    booking_id: Annotated[str, min_length(1), max_length(128)]


class MessageStart(Body):
    provider_id: Annotated[str, min_length(1), max_length(128)]


class MessageDraft(Body):
    thread_id: Annotated[str, min_length(1), max_length(128)]
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    mentions: Annotated[list[str], max_items(20)] = ABSENT
    mention_spans: Any = ABSENT


class MessageSend(Body):
    thread_id: Annotated[str, min_length(1), max_length(128)]
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    draft_token: Annotated[str, min_length(1), max_length(2000)]
    mentions: Annotated[list[str], max_items(20)] = ABSENT
    mention_spans: Any = ABSENT


lessons_input = ObjectSchema(Lessons)
empty_input = ObjectSchema(Empty)
book_for_child_input = ObjectSchema(BookForChild)
cancel_for_child_input = ObjectSchema(CancelForChild)
message_start_input = ObjectSchema(MessageStart)
message_draft_input = ObjectSchema(MessageDraft)
message_send_input = ObjectSchema(MessageSend)
