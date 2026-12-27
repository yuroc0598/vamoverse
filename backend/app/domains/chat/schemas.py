from typing import Annotated, Any, Literal, Self

from pydantic import ConfigDict, Field, StringConstraints, model_validator

from app.core import text
from app.core.bodies import Body
from app.core.fields import LeftOut, Refusal, says
from app.shared.wording import ERROR_REASONS

START_IDS = ("player_id", "offering_id", "provider_id", "event_id", "registration_id", "group_id", "user_id", "session_id")


class StartThread(Body):
    booking_id: Annotated[
        LeftOut[str],
        says(lambda booking: 1 <= text.code_points(booking) <= 128, ERROR_REASONS["invalid_input"]),
        Field(description="A pending paid-hitting booking: opens the 1:1 with the adult who booked."),
    ] = None
    player_id: Annotated[LeftOut[str], Field(description="A player on your client list (coaches only).")] = None
    offering_id: Annotated[LeftOut[str], Field(description="A lesson group you coach (coaches only).")] = None
    provider_id: Annotated[LeftOut[str], Field(description="A coach, to open your direct chat with them.")] = None
    event_id: Annotated[LeftOut[str], Field(description="A camp or tournament.")] = None
    registration_id: Annotated[LeftOut[str], Field(description="A sign-up: opens the chat with that family (coaches only).")] = None
    group_id: Annotated[LeftOut[str], Field(description="A group you made (coaches only).")] = None
    user_id: Annotated[LeftOut[str], Field(description="Another person you are connected with.")] = None
    session_id: Annotated[LeftOut[str], Field(description="One date of a repeating lesson series you booked.")] = None

    @model_validator(mode="after")
    def _one(self) -> Self:
        given = self.model_fields_set
        if "booking_id" in given:
            if isinstance(self.booking_id, str) and 1 <= text.code_points(self.booking_id) <= 128:
                if len(given) > 1:
                    raise Refusal(ERROR_REASONS["invalid_input"])
                return self
            raise Refusal(ERROR_REASONS["invalid_input"])
        if sum(1 for name in START_IDS if getattr(self, name)) != 1:
            raise Refusal("Choose who to message")
        return self


class SentLocation(Body):
    lat: Annotated[float | int, Field(description="North-south degrees (-90 to 90).")]
    lng: Annotated[float | int, Field(description="East-west degrees (-180 to 180).")]
    label: LeftOut[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120), Field(description="The place name.")]] = None


class SentContact(Body):
    player_id: LeftOut[Annotated[str, Field(description="An adult player to share.")]] = None
    provider_id: LeftOut[Annotated[str, Field(description="A coach to share.")]] = None


class SendMessage(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"body": "See you Saturday!"}]})
    body: LeftOut[Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000), Field(description="Text of the message.")]] = None
    mentions: LeftOut[
        Annotated[list[str], Field(max_length=20, description="Roster values for the members you picked; a stale value refuses the message.")]
    ] = None
    mention_spans: Annotated[Any, Field(description="Where each picked member sits in the body.")] = None
    location: LeftOut[Annotated[SentLocation, Field(description="A shared place instead of text.")]] = None
    contact: LeftOut[Annotated[SentContact, Field(description="A shared person instead of text.")]] = None
    quote_of: LeftOut[Annotated[str, Field(description="A message in this chat to quote.")]] = None

    @model_validator(mode="after")
    def _one_kind(self) -> Self:
        if self.location is not None and self.contact is not None:
            raise Refusal("Send text, a location, or a contact — not more than one.")
        if self.location is None and self.contact is None and not text.trim(self.body or ""):
            raise Refusal("Write a message, or share a location or a contact.")
        return self


class EditMessage(Body):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000), Field(description="The new text.")]
    mentions: LeftOut[
        Annotated[list[str], Field(max_length=20, description="Roster values for the members you picked; a stale value refuses the message.")]
    ] = None
    mention_spans: Annotated[Any, Field(description="Where each picked member sits in the body.")] = None


class ReactionForm(Body):
    emoji: Annotated[str, Field(description="One of the six reactions.")]


class ReadPosition(Body):
    through_message_id: Annotated[str, Field(description="The last message you have read.")]


class SearchThreads(Body):
    q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80), Field(description="What to find in names and handles.")]


class SearchMessages(Body):
    q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80), Field(description="What to find in message text.")]
    after: Annotated[str | None, StringConstraints(max_length=120), Field(description="The next cursor from the previous answer.")] = None
    limit: LeftOut[Annotated[int, Field(ge=1, le=50, description="How many hits (default 20, at most 50).")]] = None


class NewBroadcast(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"body": "Rain plan", "mode": "private"}]})
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000), Field(description="The message text, one for all.")]
    mode: Annotated[Literal["private", "group"], Field(description="Private chats, or one new group.")]
    name: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=60), Field(description="The new group name (group only).")] = None
    excluded_user_ids: Annotated[list[str] | None, Field(max_length=500, description="Take these people off.")] = None
    included_user_ids: Annotated[list[str] | None, Field(max_length=500, description="Add these people.")] = None


class EditBroadcast(Body):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000), Field(description="The new text for all deliveries.")]
