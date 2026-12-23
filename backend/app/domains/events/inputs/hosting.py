from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal

from app.core import text as core_text
from app.core.fields import EMAIL
from app.core.schemas import (
    Input,
    Issue,
    RuledInput,
    Text,
    maximum,
    pattern,
    trim,
)


class EventId(Input):
    event_id: str


class HostInvite(RuledInput):
    event_id: str
    email: Annotated[str | None, Text(pattern(EMAIL))] = None
    phone: Annotated[str | None, Text(trim, maximum(32))] = None
    user_id: str | None = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        given = data.get("email"), core_text.trim(data.get("phone") or ""), data.get("userId")
        return [] if sum(map(bool, given)) == 1 else [Issue("Choose a co-host by name, @username, or phone")]


class RespondHost(Input):
    event_id: str
    accept: bool


class HostRef(Input):
    event_id: str
    host_id: str


class HostingQuery(Input):
    scope: Literal["upcoming", "past", "drafts"] = "upcoming"
    kind: Literal["camp", "match"] | None = None
