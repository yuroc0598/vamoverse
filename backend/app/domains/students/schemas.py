from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, EMAIL, LeftOut, PersonName, Refusal, says

Email = Annotated[str | None, says(re.compile(EMAIL, re.ASCII).search, "Enter an email address.")]
Phone = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=32), BLANK_IS_NONE]
GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
PlayerIds = Annotated[list[str], Field(min_length=1, max_length=500)]


class ClientSearch(Body):
    search: Annotated[str, StringConstraints(max_length=80)] = ""
    include_archived: bool = False
    booked: bool = False


class ClientChanges(Body):
    note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=2000), BLANK_IS_NONE] = None
    status: LeftOut[Literal["active", "archived"]] = None


class NewContact(Body):
    name: PersonName
    email: Email = None
    phone: Phone = None


class NewClientInvites(Body):
    contacts: Annotated[LeftOut[list[NewContact]], Field(min_length=1, max_length=500)] = None
    text: Annotated[LeftOut[str], StringConstraints(max_length=100_000)] = None

    @model_validator(mode="after")
    def _either(self) -> NewClientInvites:
        if ("contacts" in self.model_fields_set) == ("text" in self.model_fields_set):
            raise Refusal("Send either contacts or text.")
        return self


class PreviewInvites(Body):
    text: Annotated[str, StringConstraints(max_length=100_000)]


class TextInvitePerson(Body):
    name: Annotated[LeftOut[str], StringConstraints(strip_whitespace=True, max_length=80), says(lambda name: len(name) > 0, "Required")] = None
    phone: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]


class TextInvites(Body):
    people: Annotated[list[TextInvitePerson], Field(min_length=1, max_length=10)]


class NewGroup(Body):
    name: GroupName
    player_ids: PlayerIds


class RenameGroup(Body):
    name: GroupName


class GroupMembers(Body):
    player_ids: PlayerIds


class SendInvites(Body):
    player_ids: PlayerIds
    offering_id: LeftOut[str] = None
    event_id: LeftOut[str] = None

    @model_validator(mode="after")
    def _one_target(self) -> SendInvites:
        if ("offering_id" in self.model_fields_set) == ("event_id" in self.model_fields_set):
            raise Refusal("Pick a camp or a lesson group")
        return self


class JoinCoach(Body):
    code: Annotated[str, StringConstraints(min_length=1, max_length=40), Field(description="The coach's invite code.")]
    player_id: LeftOut[str] = None
