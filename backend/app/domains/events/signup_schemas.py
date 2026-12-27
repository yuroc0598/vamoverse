from typing import Annotated, Any, Literal

from pydantic import ConfigDict, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, LeftOut, PersonName, Refusal, ShownQuestions, text_up_to
from app.domains.bookings.types import CancelReasonKey

PartnerCode = Annotated[str, StringConstraints(min_length=1, max_length=32)]

type SignupScope = Literal["upcoming", "past"]


class WaiverConsent(Body):
    waiver_id: str
    signature_name: PersonName
    agree: bool | None = None

    @model_validator(mode="after")
    def _agreed(self) -> Any:
        if self.agree is not True:
            raise Refusal("Agree to the waiver to sign up")
        return self


class SignupEntry(Body):
    player_id: str = Field(description="The player signing up: yourself or a junior you manage.")
    option_id: str = Field(description="The week, day, or division they join.")
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = Field(
        default=None, description="The version from that option's quote. Omit to skip the recheck."
    )
    partner_code: Annotated[str | None, StringConstraints(min_length=1, max_length=32)] = Field(
        default=None, description="Invite code from the partner's link, for doubles."
    )
    looking_for_partner: bool | None = Field(default=None, description="True to be matched with a partner later, for doubles.")


class PartnerInviteCode(Body):
    invite_code: PartnerCode = Field(description="Invite code from the partner's link.")


class PartnerLooking(Body):
    looking_for_partner: Literal[True] = Field(description="Must be true: asks to be matched with a partner later.")


class NewRegistration(Body):
    model_config = ConfigDict(
        json_schema_extra={"examples": [{"optionId": "eop_2h8j4k6l9m1n3p5q7rty", "playerId": "ply_4h8j2k6l9m1n3p5q7rty", "photoConsent": True}]}
    )
    entries: LeftOut[Annotated[list[SignupEntry], Field(min_length=1, max_length=6)]] = Field(
        default=None, description="One entry per player. Leave out to sign up a single player with optionId and playerId."
    )
    option_id: LeftOut[str] = Field(default=None, description="The week, day, or division. Only for signing up one player.")
    player_id: LeftOut[str] = Field(default=None, description="Yourself or a junior you manage. Only for signing up one player.")
    photo_consent: bool = Field(description="Whether the organizer may use photos of these players.")
    waiver: WaiverConsent | None = Field(default=None, description="The signed waiver, when the event asks for one.")
    partner: PartnerInviteCode | PartnerLooking | None = Field(default=None, description="Doubles partner: their invite code, or ask to be matched later.")
    method: Literal["card", "venmo", "zelle", "cash"] | None = Field(default=None, description="How you will pay, when the event is not free.")
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None

    @model_validator(mode="after")
    def _wants_players(self) -> Any:
        entries = (
            self.entries
            if self.entries is not None
            else ([{"player_id": self.player_id, "option_id": self.option_id}] if self.option_id and self.player_id else [])
        )
        if not entries:
            raise Refusal("Pick who’s playing.", "players_required", field="entries")
        if len({e["player_id"] if isinstance(e, dict) else e.player_id for e in entries}) != len(entries):
            raise Refusal("Each player can only be picked once.", "players_repeated", field="entries")
        return self


class QuotePlayers(Body):
    player_ids: Annotated[list[str], Field(min_length=1, max_length=6, description="Yourself and juniors you manage, up to six.")]


class PaidMethod(Body):
    method: Literal["cash", "venmo", "zelle"] | None = Field(default=None, description="How it was paid. Leave out when unknown.")
    seen_cents: int | None = None
    shown: ShownQuestions = None


class ChangedPaidMethod(Body):
    method: Literal["cash", "venmo", "zelle"] = Field(description="The corrected way it was paid.")


class SentRefund(Body):
    refund_id: LeftOut[Annotated[str, StringConstraints(min_length=1, max_length=100)]] = Field(
        default=None, description="Marks only this refund. Leave out to mark every unsent refund on the sign-up."
    )


class ChosenRefund(Body):
    refund: Literal["full", "policy", "none"] = Field(description="full gives everything back, policy follows the event's refund rule, none keeps it all.")


class MovedRegistration(Body):
    to_option_id: str = Field(description="The week, day, or division to switch to.")
    refund: LeftOut[Literal["full", "policy", "none"]] = Field(default=None, description="How much of the old price goes back. Leave out to keep it all.")


class WithdrawnRegistration(Body):
    reason: Annotated[str | None, text_up_to(300), BLANK_IS_NONE] = Field(default=None, description="Why the entry is withdrawn. The family sees it.")


DayRemoveReason = CancelReasonKey


class ReasonInput(Body):
    reason_key: DayRemoveReason | None = Field(default=None, description="Why it is cancelled. The family sees it next to the note.")
    note: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = Field(default=None, description="Optional note shown with the reason.")
    reason: Annotated[str | None, text_up_to(300), BLANK_IS_NONE] = Field(
        default=None, description="Free-text reason, for older apps. reason_key wins when both are sent."
    )


class DayRemoveInput(ReasonInput):
    @model_validator(mode="after")
    def _reasoned(self) -> Any:
        if self.reason_key is None and not self.reason:
            raise Refusal("Pick a reason.", "reason_required")
        return self


class DayCancelConfirmInput(Body):
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None
    reason_key: CancelReasonKey | None = Field(default=None, description="Why; required when cancelling for more than one child.")
    note: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = Field(default=None, description="Optional note shown with the reason.")


class DayCancelBulkPreviewInput(Body):
    day_id: str = Field(description="The camp day to cancel.")
    player_ids: Annotated[
        LeftOut[list[str]], Field(min_length=1, max_length=6, description="Whose days to cancel. Leave out for every child of yours on this day.")
    ] = None


class DayCancelBulkInput(DayCancelBulkPreviewInput, DayCancelConfirmInput):
    pass


class TakeoffDaysPreviewInput(Body):
    day_ids: Annotated[list[str], Field(min_length=1, max_length=31, description="The camp days to take the player off.")]


class TakeoffDaysInput(TakeoffDaysPreviewInput, ReasonInput):
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None

    @model_validator(mode="after")
    def _reasoned(self) -> Any:
        if self.reason_key is None and not self.reason:
            raise Refusal("Pick a reason.", "reason_required")
        return self


class SignupCancelBulkPreviewInput(Body):
    event_id: str = Field(description="The camp to cancel sign-ups in.")
    player_ids: Annotated[
        LeftOut[list[str]], Field(min_length=1, max_length=6, description="Whose sign-ups to cancel. Leave out for every sign-up of yours in this camp.")
    ] = None


class SignupCancelBulkInput(SignupCancelBulkPreviewInput, DayCancelConfirmInput):
    pass


class DeclineConfirmInput(Body):
    version: str | None = Field(default=None, description="The version from the decline question. Omit to skip the recheck.")


class SignupCancelInput(Body):
    version: Annotated[str | None, StringConstraints(min_length=1, max_length=200)] = None


class SetAttendance(Body):
    status: Literal["present", "absent"] | None = Field(description="Null clears the mark.")
