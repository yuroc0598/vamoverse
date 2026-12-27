from __future__ import annotations

from typing import Annotated, Literal

from app.core.schemas import Input, IsoDate, Items, Opt, Text, blank_to_none, maximum, minimum, trim


class BookTimeInput(Input):
    slot_token: Annotated[str, Text(minimum(20), maximum(1200))]
    player_id: str | None = None
    use_credit: Opt[bool] = False
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    request_id: Opt[Annotated[str, Text(minimum(8), maximum(64))]] = None


class SessionId(Input):
    session_id: str


class BookingRepeat(Input):
    until_date: IsoDate


class BookingCreate(Input):
    session_id: str
    player_ids: Opt[Annotated[list[str], Items(minimum(1), maximum(6))]] = None
    use_credit: Opt[bool] = False
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    request_id: Opt[Annotated[str, Text(minimum(8), maximum(64))]] = None
    waitlist_player_ids: Opt[Annotated[list[str], Items(maximum(6))]] = None
    request_player_ids: Opt[Annotated[list[str], Items(maximum(6))]] = None
    repeat: BookingRepeat | None = None


class MineScope(Input):
    scope: Literal["upcoming", "past"] = "upcoming"


class BookingId(Input):
    booking_id: str


class BookingToken(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None


class ChangeMethodInput(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    method: Literal["venmo", "zelle", "cash"]


class MoveTo(Input):
    booking_id: str
    session_id: str
    token: Annotated[str | None, Text(maximum(64))] = None


class MoveAnswer(Input):
    booking_id: str
    answer: Literal["ok"]
    token: Annotated[str | None, Text(maximum(64))] = None


class AcceptInvite(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    all_in_series: Opt[bool] = False
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    sent: bool | None = None
    use_credit: bool = False


class CancelBooking(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    waive_fee: Opt[bool] = False
    all_in_series: Opt[bool] = False


class DeclineInvite(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    all_in_series: Opt[bool] = False


class AddPlayer(Input):
    session_id: str
    player_id: str
    all_future: Opt[bool] = False


class InvitePlayer(Input):
    session_id: str
    player_id: str


class InvitePhone(Input):
    session_id: str
    phone: Annotated[str, Text(trim, minimum(7), maximum(32))]
    name: Annotated[str | None, Text(trim, maximum(80), blank_to_none)] = None


class AttendanceInput(Input):
    booking_id: str
    outcome: Literal["attended", "no_show"]
    waive_fee: Opt[bool] = False


class MarkPaid(Input):
    booking_id: str
    method: Literal["cash", "venmo", "zelle"] | None = None
    seen_cents: int | None = None
    shown: list[str] | None = None


class ChangePaidInput(Input):
    booking_id: str
    method: Literal["cash", "venmo", "zelle"]


class MarkSent(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    method: Literal["venmo", "zelle"]


class RefundSent(Input):
    booking_id: str
    refund_id: Opt[Annotated[str, Text(minimum(1), maximum(100))]] = None


class CancelSession(Input):
    session_id: str
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None


class CancelDay(Input):
    date: IsoDate
    reason: Annotated[str | None, Text(trim, maximum(300), blank_to_none)] = None
    version: Annotated[str | None, Text(trim, blank_to_none)] = None
