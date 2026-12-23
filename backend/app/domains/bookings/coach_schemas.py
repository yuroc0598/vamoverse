from typing import Annotated, Literal

from pydantic import StringConstraints

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, text_up_to

PhoneNumber = Annotated[str, StringConstraints(strip_whitespace=True, min_length=7, max_length=32)]
ShortId = Annotated[str, StringConstraints(min_length=1, max_length=100)]
Note = Annotated[str | None, text_up_to(300), BLANK_IS_NONE]


class Attendance(Body):
    outcome: Literal["attended", "no_show"]
    waive_fee: bool = False


class MarkPaid(Body):
    method: Literal["cash", "venmo", "zelle"] | None = None


class ChangePaid(Body):
    method: Literal["cash", "venmo", "zelle"]


class MarkRefundSent(Body):
    refund_id: ShortId | None = None


class AddPlayer(Body):
    player_id: str
    all_future: bool = False


class InvitePlayer(Body):
    player_id: str


class PhoneInviteToSession(Body):
    phone: PhoneNumber
    name: Annotated[str | None, text_up_to(80), BLANK_IS_NONE] = None


class CancelSession(Body):
    reason: Note = None


class SessionEveryoneCame(Body):
    pass


class EventEveryoneCame(Body):
    pass
