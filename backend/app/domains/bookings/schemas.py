from typing import Annotated, Literal, Self

from pydantic import ConfigDict, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import Day, LeftOut, Refusal, text_up_to
from app.domains.bookings.types import CancelReasonKey
from app.domains.schedule.schemas import IfDeclined, MoveNote, ReasonKey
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
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None
    supersedes_request_id: str | None = None
    repeat_version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None
    sent: Annotated[bool | None, Field(description="True books and reports the payment together; false or absent books without reporting.")] = None
    seen_total_cents: Annotated[int | None, Field(description="The total the sheet showed; a changed total stops the booking.")] = None


class Cancellation(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"allInSeries": True}]})
    all_in_series: Annotated[bool, Field(description="Cancel this booking in every future session of the series too.")] = False
    waive_fee: Annotated[bool, Field(description="Coaches only: let an owed fee go.")] = False
    player_ids: Annotated[LeftOut[list[str]], Field(min_length=1, max_length=6, description="Whose spots to cancel.")] = None
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None
    reason_key: Annotated[CancelReasonKey | None, Field(description="Why; required when cancelling for chosen players.")] = None
    note: Annotated[str | None, text_up_to(120)] = None


class OpenTimeBooking(Body):
    slot_token: Annotated[str, Field(min_length=20, max_length=1200, description="The slotToken of the open time you picked.")]
    player_id: Annotated[str | None, Field(description="One of your juniors; leave out to book yourself.")] = None
    use_credit: Annotated[bool, Field(description="Pay with a prepaid lesson when one fits.")] = False
    method: Annotated[PayMethod | None, Field(description="One of the session’s payOptions.")] = None
    terms_version: Annotated[str | None, Field(max_length=120, description="The termsVersion from the quote you showed.")] = None


class PayMethodChange(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"method": "zelle"}]})
    method: Annotated[Literal["venmo", "zelle", "cash"], Field(description="Card payments move through checkout links instead.")]


class MoveBooking(Body):
    session_id: Annotated[str, Field(description="One sessionId from move-targets.")]


class MoveAnswer(Body):
    answer: Annotated[Literal["ok"], Field(description="Always ok: saying nothing counts as ok too.")]


class AcceptInvite(Body):
    all_in_series: Annotated[bool, Field(description="Accept every open invite for the same player in the series.")] = False
    method: Annotated[PayMethod | None, Field(description="How you will pay. An invitation that costs something needs this or useCredit.")] = None
    sent: Annotated[bool | None, Field(description="You sent the money: book and report together. False only picks.")] = None
    use_credit: Annotated[bool, Field(description="Pay with a prepaid lesson when one fits.")] = False


class DeclineInvite(Body):
    all_in_series: Annotated[bool, Field(description="Decline every open invite for the same player in the series.")] = False


class MoveRequestAnswer(Body):
    player_id: str
    choice: Annotated[Literal["yes", "no"], Field(description="Yes moves along when the class does; no takes this player off at no charge if it moves.")]


class MoveRequestAnswers(Body):
    version: Annotated[str, Field(description="The version on the card this person saw.")]
    answers: Annotated[list[MoveRequestAnswer], Field(min_length=1, max_length=12)]


class MoveOk(Body):
    version: Annotated[str, Field(description="The version on the card this person saw.")]
    player_ids: Annotated[list[str], Field(min_length=1, max_length=12)]


class MoveCantMakeIt(Body):
    version: Annotated[str, Field(description="The version on the card this person saw.")]
    player_ids: Annotated[list[str], Field(min_length=1, max_length=12)]
    reason_key: ReasonKey | None = None
    note: MoveNote = None


class MoveAskPlace(Body):
    court_id: str | None = None
    text: str | None = None

    @model_validator(mode="after")
    def _one_place(self) -> Self:
        if self.court_id is not None and self.text is not None:
            raise Refusal("Pick a court or a place name, not both.")
        if self.court_id is None and (self.text is None or not self.text.strip()):
            raise Refusal("Pick a court or a place name.")
        return self


class FamilyMoveAsk(Body):
    version: Annotated[str, Field(description="The version from move-targets.")]
    time: Annotated[str | None, Field(description="The ref of the picked time, if any.")] = None
    place: Annotated[MoveAskPlace | None, Field(description="The picked court, if any.")] = None
    reason_key: ReasonKey
    note: MoveNote = None
    if_declined: IfDeclined
    supersedes: str | None = None


class MoveRetract(Body):
    version: Annotated[str, Field(description="The version on the card this person saw.")]
