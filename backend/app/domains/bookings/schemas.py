from typing import Annotated, Literal

from pydantic import ConfigDict, Field

from app.core.bodies import Body
from app.core.fields import Day, LeftOut
from app.shared.types import PayMethod

type BookingScope = Literal["upcoming", "past"]


class EveryWeek(Body):
    until_date: Day


class NewBooking(Body):
    model_config = ConfigDict(
        json_schema_extra={"examples": [{"sessionId": "ses_9f2k41x7q8mz3p5w6vbn", "playerIds": ["ply_4h8j2k6l9m1n3p5q7rty"], "method": "card"}]}
    )
    session_id: str
    player_ids: Annotated[LeftOut[list[str]], Field(min_length=1, max_length=6, description="Yourself when left out; juniors you manage by id.")] = None
    waitlist_player_ids: Annotated[list[str], Field(max_length=6, default_factory=list, description="Join the waitlist instead of booking.")]
    request_player_ids: Annotated[list[str], Field(max_length=6, default_factory=list, description="Ask the coach to approve joining.")]
    repeat: Annotated[EveryWeek | None, Field(description="Book the same weekday until this date.")] = None
    use_credit: Annotated[bool, Field(description="Pay with a prepaid lesson when one fits.")] = False
    method: Annotated[PayMethod | None, Field(description="One of the session’s payOptions.")] = None


class Cancellation(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"allInSeries": True}]})
    all_in_series: Annotated[bool, Field(description="Cancel this booking in every future session of the series too.")] = False
    waive_fee: Annotated[bool, Field(description="Coaches only: let an owed fee go.")] = False


class OpenTimeBooking(Body):
    slot_token: Annotated[str, Field(min_length=20, max_length=1200, description="The slotToken of the open time you picked.")]
    player_id: Annotated[str | None, Field(description="One of your juniors; leave out to book yourself.")] = None
    use_credit: Annotated[bool, Field(description="Pay with a prepaid lesson when one fits.")] = False
    method: Annotated[PayMethod | None, Field(description="One of the session’s payOptions.")] = None


class PayMethodChange(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"method": "zelle"}]})
    method: Annotated[Literal["venmo", "zelle", "cash"], Field(description="Card payments move through checkout links instead.")]


class MoveBooking(Body):
    session_id: Annotated[str, Field(description="One sessionId from move-targets.")]


class MoveAnswer(Body):
    answer: Annotated[Literal["ok"], Field(description="Always ok: saying nothing counts as ok too.")]


class AcceptInvite(Body):
    all_in_series: Annotated[bool, Field(description="Accept every open invite for the same player in the series.")] = False
    method: Annotated[PayMethod | None, Field(description="How you will pay, when the session offers several ways.")] = None


class DeclineInvite(Body):
    all_in_series: Annotated[bool, Field(description="Decline every open invite for the same player in the series.")] = False
