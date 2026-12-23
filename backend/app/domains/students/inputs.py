from typing import Annotated, Any, Literal

from app.core.fields import EMAIL
from app.core.issues import Issue
from app.core.schemas import Input, Items, Opt, RuledInput, Text, blank_to_none, change, maximum, minimum, pattern, trim

ContactName = Annotated[str, Text(trim, minimum(1, "Required"), maximum(80))]
ContactEmail = Annotated[str | None, Text(pattern(EMAIL), blank_to_none)]
ContactPhone = Annotated[str | None, Text(trim, maximum(32), blank_to_none)]


class ContactRowInput(Input):
    name: ContactName
    email: ContactEmail = None
    phone: ContactPhone = None


class ClientUpdateInput(Input):
    player_id: str
    notes: Annotated[str | None, Text(trim, maximum(2000), change(lambda v: v or None))] = None
    status: Opt[Literal["active", "archived"]] = None


class InviteTargetsInput(Input):
    player_id: str


class TextInvitePerson(Input):
    name: Opt[Annotated[str, Text(trim, minimum(1, "Required"), maximum(80))]] = None
    phone: Annotated[str, Text(trim, minimum(1), maximum(32))]


class TextInvitesInput(Input):
    people: Annotated[list[TextInvitePerson], Items(minimum(1), maximum(10))]


class PlayerId(Input):
    player_id: str


class GroupCreate(Input):
    name: Annotated[str, Text(trim, minimum(1), maximum(60))]
    player_ids: Annotated[list[str], Items(minimum(1), maximum(500))]


class GroupRename(Input):
    group_id: str
    name: Annotated[str, Text(trim, minimum(1), maximum(60))]


class GroupId(Input):
    group_id: str


class GroupMembers(Input):
    group_id: str
    player_ids: Annotated[list[str], Items(minimum(1), maximum(500))]


class InviteSend(RuledInput):
    player_ids: Annotated[list[str], Items(minimum(1), maximum(500))]
    offering_id: Opt[str] = None
    event_id: Opt[str] = None

    @classmethod
    def across(cls, data: Any) -> list[Issue]:
        if bool(data.get("offeringId")) == bool(data.get("eventId")):
            return [Issue("Pick a camp or a lesson group")]
        return []


class ClientsList(Input):
    search: Opt[Annotated[str, Text(maximum(80))]] = None
    include_archived: Opt[bool] = False
    booked: Opt[bool] = False


class ClientsImport(RuledInput):
    contacts: Opt[Annotated[list[ContactRowInput], Items(minimum(1), maximum(500))]] = None
    text: Opt[Annotated[str, Text(maximum(100_000))]] = None

    @classmethod
    def across(cls, data: Any) -> list[Issue]:
        if ("contacts" in data) == ("text" in data):
            return [Issue("Send either contacts or text.")]
        return []


class ClientsPreview(Input):
    text: Annotated[str, Text(maximum(100_000))]


class ClientsInviteId(Input):
    invite_id: str


class ClientsJoin(Input):
    code: Annotated[str, Text(minimum(1), maximum(40))]
    player_id: Opt[str] = None


class ClientsLeave(Input):
    provider_id: str
