from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal

from pydantic import model_validator

from app.core import clock, numbers
from app.core.issues import Issue
from app.core.schemas import (
    Always,
    Check,
    HttpsLink,
    Input,
    IsoDate,
    Items,
    Num,
    Opt,
    RuledInput,
    SameType,
    SessionPrice,
    Text,
    TimeZone,
    WallTime,
    blank_to_none,
    change,
    lower,
    maximum,
    minimum,
    pattern,
    refuse,
    trim,
    whole,
)

blank_to_none_when_sent = change(lambda v: v or None)


class CourtsList(Input):
    active_only: Opt[bool] = None


class CourtId(Input):
    court_id: str


class CertificationInput(RuledInput):
    id: Opt[str] = None
    name: Annotated[str, Text(trim, minimum(1, "Enter the certification name"), maximum(80))]
    level: Annotated[str | None, Text(trim, maximum(80), blank_to_none)] = None
    year_earned: Annotated[
        int | None,
        Num(
            whole,
            minimum(1950, "Enter the year you earned it"),
            Check(test=lambda v: not isinstance(v, bool) and v <= clock.now().year + 1, message="That year is in the future"),
        ),
    ] = None
    expires_on: Annotated[IsoDate | None, Always()] = None
    proof_url: Annotated[str | None, HttpsLink(maximum(500))] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        expires, earned = data.get("expiresOn"), data.get("yearEarned")
        if not isinstance(expires, str) or not expires or not isinstance(earned, int | float):
            return []
        in_order = numbers.parse_number(expires[:4]) >= earned
        return [] if in_order else [Issue("The expiry date is before the year earned", ("expiresOn",))]


class CourtInput(Input):
    id: Opt[str] = None
    name: Annotated[str, Text(trim, minimum(1), maximum(120))]
    address: Annotated[str | None, Text(trim, maximum(200), blank_to_none)] = None
    notes: Annotated[str | None, Text(trim, maximum(500), blank_to_none)] = None
    booking_url: Annotated[str | None, HttpsLink()] = None
    booking_note: Annotated[str | None, Text(trim, maximum(200), blank_to_none)] = None
    active: Opt[bool] = None
    latitude: Annotated[float | None, Num(minimum(-90), maximum(90))] = None
    longitude: Annotated[float | None, Num(minimum(-180), maximum(180))] = None
    place_id: Annotated[str | None, Text(trim, maximum(255), blank_to_none)] = None


class CourtsReorderInput(Input):
    court_ids: Annotated[list[str], Items(minimum(1), maximum(200))]


class HoursBlock(Input):
    weekday: Annotated[int, Num(whole, minimum(0), maximum(6))]
    start_time: WallTime
    end_time: WallTime
    court_id: str | None = None


class HoursInput(Input):
    hours: Annotated[list[HoursBlock], Items(maximum(70))]
    gap_minutes: Opt[Annotated[Literal[0, 15, 30], SameType()]] = None


class TimeOffInput(Input):
    date: IsoDate
    start_time: WallTime
    end_time: WallTime
    weekly: Opt[bool] = False
    until: IsoDate | None = None
    note: Annotated[str | None, Text(trim, maximum(200), blank_to_none_when_sent)] = None


class ProviderSetupInput(Input):
    offers_coaching: bool
    offers_hitting: bool

    @model_validator(mode="after")
    def _refine(self) -> ProviderSetupInput:
        if not self.offers_coaching and not self.offers_hitting:
            refuse("Choose coaching, hitting, or both")
        return self


pct = Annotated[int, Num(whole, minimum(0), maximum(100))]


class ProviderUpdateInput(Input):
    slug: Opt[Annotated[str, Text(trim, lower, pattern(r"\A[a-z0-9][a-z0-9-]{2,39}\Z", "Use 3–40 letters, numbers, or dashes"))]] = None
    offers_coaching: Opt[bool] = None
    offers_hitting: Opt[bool] = None
    headline: Annotated[str | None, Text(trim, maximum(120), blank_to_none_when_sent)] = None
    bio: Annotated[str | None, Text(trim, maximum(2000), blank_to_none_when_sent)] = None
    role_label: Annotated[str | None, Text(trim, maximum(40), blank_to_none_when_sent)] = None
    home_area: Annotated[str | None, Text(trim, maximum(120), blank_to_none_when_sent)] = None
    timezone: Opt[TimeZone] = None
    rate_private_cents: SessionPrice | None = None
    rate_semi_private_cents: SessionPrice | None = None
    rate_group_cents: SessionPrice | None = None
    group_capacity: Annotated[int | None, Num(whole, minimum(2), maximum(40))] = None
    rate_hitting_cents: SessionPrice | None = None
    private_minutes: Annotated[int | None, Num(whole, minimum(15), maximum(240))] = None
    hitting_minutes: Annotated[int | None, Num(whole, minimum(15), maximum(240))] = None
    cancel_window_hours: Opt[Annotated[int, Num(whole, minimum(0), maximum(168))]] = None
    late_cancel_fee_pct: Opt[pct] = None
    no_show_fee_pct: Opt[pct] = None
    listed: Opt[bool] = None


class TimeOffRemoveInput(Input):
    id: str


class CertificationDeleteInput(Input):
    id: str


class ReviewSafetyInput(Input):
    provider_id: str
    approve: bool


class MypageUpdateInput(Input):
    show_credentials: Opt[bool] = None
    show_upcoming: Opt[bool] = None
    hide_session_id: Opt[str] = None
    unhide_session_id: Opt[str] = None
    hide_event_id: Opt[str] = None
    unhide_event_id: Opt[str] = None
    hide_offering_id: Opt[str] = None
    unhide_offering_id: Opt[str] = None


class SafetySubmission(Input):
    method: Literal["usta_safe_play", "background_check"]
    reference: Annotated[str, Text(trim, minimum(3), maximum(200))]
