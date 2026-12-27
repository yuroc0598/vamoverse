from typing import Annotated, Literal

from app.core.schemas import (
    Input,
    Opt,
    Text,
    blank_to_none,
    maximum,
    minimum,
    trim,
)


class MarkAttendanceInput(Input):
    registration_id: str
    day_id: str
    status: Literal["present", "absent"] | None


class MoveRegistrationInput(Input):
    registration_id: str
    to_option_id: str
    refund: Opt[Literal["full", "policy", "none"]] = None


class RemoveRegistrationInput(Input):
    registration_id: str
    refund: Literal["full", "policy", "none"]


class MarkPaidInput(Input):
    registration_id: str
    method: Literal["cash", "venmo", "zelle"] | None = None
    seen_cents: int | None = None
    shown: list[str] | None = None


class ChangePaidInput(Input):
    registration_id: str
    method: Literal["cash", "venmo", "zelle"]


class MarkSentInput(Input):
    registration_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    method: Literal["venmo", "zelle"]


class RefundSentInput(Input):
    registration_id: str
    refund_id: Opt[Annotated[str, Text(minimum(1), maximum(100))]] = None


class WithdrawInput(Input):
    registration_id: str
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None
