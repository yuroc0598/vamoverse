import re
from typing import Annotated, Literal, Self, TypedDict

from pydantic import ConfigDict, Field, model_validator

from app.core.bodies import Body
from app.core.errors import AppError
from app.core.fields import Day, LeftOut, ShownQuestions, says
from app.domains.bookings.types import FamilyAsk, QuoteOnceIn, QuotePlayer
from app.domains.payments.types import HowToPay
from app.shared.types import PayMethod

SNAPSHOT = re.compile(r"\A[a-f0-9]{64}\Z", re.ASCII)


class QuoteEntry(Body):
    player_id: Annotated[str, Field(description="The player this line is for.")]
    option_id: Annotated[str, Field(description="The price option this player takes.")]


class QuoteRepeat(Body):
    until_date: Annotated[Day, Field(description="The last day the repeat runs.")]


class QuoteWish(Body):
    session_id: Annotated[LeftOut[str], Field(description="The lesson session to price. Send sessionId or eventId, not both.")] = None
    event_id: Annotated[LeftOut[str], Field(description="The camp or tournament to price. Send sessionId or eventId, not both.")] = None
    player_ids: Annotated[
        LeftOut[list[str]], Field(max_length=6, description="Who plays, when every player takes the same option. Send playerIds or entries.")
    ] = None
    entries: Annotated[LeftOut[list[QuoteEntry]], Field(max_length=6, description="Who plays with which option each. Send playerIds or entries.")] = None
    method: Annotated[PayMethod | None, Field(description="How to pay. Leave it out to price every way.")] = None
    repeat: Annotated[QuoteRepeat | None, Field(description="Repeat the booking weekly until the date.")] = None


class MarkSent(Body):
    model_config = ConfigDict(json_schema_extra={"examples": [{"method": "venmo"}]})
    method: Literal["venmo", "zelle"] = Field(description="How you sent what you owe.")
    seenAmountCents: Annotated[int | None, Field(description="What the family saw as owed. Left out when not shown.")] = None


class OrderPaid(Body):
    method: Annotated[Literal["cash", "venmo", "zelle"] | None, Field(description="How the family paid. Leave it out when the money is still on its way.")] = (
        None
    )
    ledger_snapshot: Annotated[
        LeftOut[str],
        says(SNAPSHOT.fullmatch, "That total changed. Refresh Money and try again.", "order_payment_changed"),
        Field(description="The snapshot from the order page, proving the total did not change."),
    ] = None
    seen_cents: int | None = None
    shown: ShownQuestions = None


class BookingRelease(Body):
    registration_id: LeftOut[str] = None

    @model_validator(mode="after")
    def _booking_only(self) -> Self:
        if self.registration_id:
            raise AppError("invalid_input", "Send bookingId or registrationId.")
        return self


class RegistrationRelease(Body):
    booking_id: LeftOut[str] = None

    @model_validator(mode="after")
    def _registration_only(self) -> Self:
        if self.booking_id:
            raise AppError("invalid_input", "Send bookingId or registrationId.")
        return self


class MoneyMessage(Body):
    message_ref: Annotated[str, Field(min_length=1, max_length=600, description="The messageRef the ledger returned for the row.")]


class MoneyReminder(Body):
    order_id: Annotated[LeftOut[str], Field(description="The whole order to remind about. Send orderId, bookingId or registrationId.")] = None
    booking_id: Annotated[LeftOut[str], Field(description="The booking to remind about. Send orderId, bookingId or registrationId.")] = None
    registration_id: Annotated[LeftOut[str], Field(description="The sign-up to remind about. Send orderId, bookingId or registrationId.")] = None

    @model_validator(mode="after")
    def _one_target(self) -> Self:
        seen = [self.order_id is not None, self.booking_id is not None, self.registration_id is not None]
        if sum(seen) != 1:
            raise AppError("invalid_input", "Send orderId, bookingId or registrationId.")
        return self


class ClaimAnswer(Body):
    got: Annotated[bool, Field(description="True when the money arrived; false records that it never arrived and nothing goes back.")]
    order_id: Annotated[str | None, Field(description="Answer every open check on this bill at once.")] = None
    booking_id: Annotated[str | None, Field(description="Answer the open check on this booking.")] = None
    registration_id: Annotated[str | None, Field(description="Answer the open check on this sign-up.")] = None
    shown: ShownQuestions = None


class PayHowChanges(Body):
    venmo_handle: Annotated[str | None, Field(max_length=40, description="Your Venmo username. Null clears it.")] = None
    zelle_contact: Annotated[str | None, Field(max_length=254, description="The email or mobile your Zelle uses. Null clears it.")] = None
    takes_cash: Annotated[LeftOut[bool], Field(description="Whether you take cash.")] = None


class QrUpload(Body):
    content_type: Annotated[Literal["image/jpeg", "image/png", "image/webp"], Field(description="What the screenshot or photo is.")]
    data: Annotated[str, Field(min_length=1, max_length=8000000, description="The image, base64. We keep only what the code says.")]


class QuoteLine(TypedDict):
    label: str
    amountText: str


class Quote(TypedDict):
    playersText: str
    lines: list[QuoteLine]
    feeText: str | None
    totalText: str
    totalCents: int
    players: list[QuotePlayer]
    ask: FamilyAsk | None
    notes: list[str]
    repeatText: str | None
    onceIn: QuoteOnceIn | None
    repeatVersion: str | None
    howToPay: HowToPay | None
