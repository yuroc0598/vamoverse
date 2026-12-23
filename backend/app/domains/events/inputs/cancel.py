from collections.abc import Mapping, Sequence
from typing import Annotated, Any

from app.core.schemas import (
    Input,
    Issue,
    Items,
    Opt,
    RuledInput,
    Text,
    blank_to_none,
    maximum,
    minimum,
    trim,
)


class DayRef(Input):
    event_id: str
    day_id: str


class CancelDayInput(Input):
    event_id: str
    day_id: str
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None


class CancelEventInput(Input):
    event_id: str
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None


class CancelSignupDayInput(Input):
    registration_id: str
    day_id: str
    token: Annotated[str | None, Text(maximum(64))] = None


class SetWaiverInput(Input):
    event_id: str
    body: Annotated[str, Text(trim, minimum(1), maximum(20000))]


class InviteToOptionInput(Input):
    event_id: str
    option_id: str
    player_id: str


class InviteByPhoneInput(Input):
    event_id: str
    option_id: str
    phone: Annotated[str, Text(minimum(7), maximum(20))]
    name: Annotated[str | None, Text(trim, maximum(80), blank_to_none)] = None


class PostDayPlanInput(Input):
    event_id: str
    day_id: str
    skills: Annotated[list[str], Items(minimum(1), maximum(8))]
    note: Annotated[str | None, Text(trim, maximum(120))] = None


class CancelInviteInput(RuledInput):
    registration_id: Opt[str] = None
    invite_id: Opt[str] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        if bool(data.get("registrationId")) != bool(data.get("inviteId")):
            return []
        return [Issue("Send registrationId or inviteId.", ())]
