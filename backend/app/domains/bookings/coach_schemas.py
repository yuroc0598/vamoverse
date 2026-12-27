from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, ShownQuestions, text_up_to
from app.domains.bookings.types import CancelReasonKey

PhoneNumber = Annotated[str, StringConstraints(strip_whitespace=True, min_length=7, max_length=32)]
ShortId = Annotated[str, StringConstraints(min_length=1, max_length=100)]
Note = Annotated[str | None, text_up_to(300), BLANK_IS_NONE]


class Attendance(Body):
    outcome: Literal["attended", "no_show"]
    waive_fee: bool = False


class MarkPaid(Body):
    method: Literal["cash", "venmo", "zelle"] | None = None
    seen_cents: int | None = None
    got_it_cents: int | None = None
    shown: ShownQuestions = None


class ChangePaid(Body):
    method: Literal["cash", "venmo", "zelle"]


class MarkRefundSent(Body):
    refund_id: ShortId | None = None


class AddPlayer(Body):
    player_id: str
    all_future: bool = False
    version: str | None = None
    allow_over_limit: bool = False


class InvitePlayer(Body):
    player_id: str
    lesson_request_id: str | None = None


class PhoneInviteToSession(Body):
    phone: PhoneNumber
    name: Annotated[str | None, text_up_to(80), BLANK_IS_NONE] = None


class CancelSession(Body):
    reason: Note = None
    reason_key: CancelReasonKey | None = None
    note: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = None
    version: Annotated[str | None, Field(description="The version from the preview. Show the preview first and send its version.")] = None


class SessionEveryoneCame(Body):
    absent_player_ids: list[str] | None = None
    version: str | None = None
    past_page: bool = False


class EventEveryoneCame(Body):
    absent_player_ids: list[str] | None = None
    version: str | None = None
    past_page: bool = False
