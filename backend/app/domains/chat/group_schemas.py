from __future__ import annotations

from typing import Annotated, Literal

from pydantic import ConfigDict, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, LeftOut, Refusal, text_up_to

GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]

UserIds = Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=128)]], Field(min_length=1, max_length=99)]

ReportReason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class NewChatGroup(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"name": "Saturday drills", "userIds": ["usr_2h8j4k6l9m1n3p5q7rty"]}]})
    name: GroupName
    user_ids: UserIds


class AddedMembers(Body):
    user_ids: UserIds


class ThreadName(Body):
    name: GroupName


class ThreadMuted(Body):
    muted: bool


class ThreadUnread(Body):
    unread: bool


class ThreadShowName(Body):
    show: bool


class ThreadMode(Body):
    mode: Literal["chat", "announcement"]


class NotifyChange(Body):
    tier: LeftOut[Literal["all", "mentions", "updates"]] = None
    mute: LeftOut[Literal["1h", "8h", "1w", "always"]] = None

    @model_validator(mode="after")
    def _either(self) -> NotifyChange:
        if bool(self.tier) == bool(self.mute):
            raise Refusal("Send either tier or mute.")
        return self


class PinMove(Body):
    before_thread_id: str | None


class Announcement(Body):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class MessagePin(Body):
    message_id: str


class DetailsPlace(Body):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    note: Annotated[str | None, text_up_to(500), BLANK_IS_NONE]


class DetailsEdit(Body):
    time: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    place: DetailsPlace
    description: Annotated[str | None, text_up_to(4000), BLANK_IS_NONE]
    plan: Annotated[str | None, text_up_to(2000), BLANK_IS_NONE]


class PersonReport(Body):
    reason: LeftOut[ReportReason] = None
    evidence_message_ids: LeftOut[list[str]] = None


class GroupReportForm(Body):
    reason: Literal["spam", "harassment", "other"]
