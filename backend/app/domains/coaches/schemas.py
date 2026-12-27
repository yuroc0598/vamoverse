import re
from typing import Annotated, Literal, Self

from pydantic import BeforeValidator, Field, StringConstraints, model_validator

from app.core import clock
from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, DATE, HTTPS, ClockTime, Day, LeftOut, Refusal, SessionPrice, is_https_url, says, text_up_to
from app.shared.time import is_valid_time_zone

CERT_DATE = re.compile(DATE, re.ASCII).fullmatch


def _without_line_breaks(value: object) -> object:
    if value is None:
        return None
    if not isinstance(value, str):
        raise Refusal("Use an https:// link")
    return re.sub(r"[\t\n\r]", "", value)


def _link_text(value: object) -> bool:
    return isinstance(value, str) and is_https_url(value)


ProofUrl = Annotated[
    str,
    BeforeValidator(_without_line_breaks),
    StringConstraints(strip_whitespace=True),
    BLANK_IS_NONE,
    says(_link_text, "Use an https:// link"),
    says(lambda link: len(link) <= 500, "Use at most 500 characters."),
]

CourtName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


def _earned_this_year(year: int) -> bool:
    return year <= clock.now().year + 1


def _cert_name(name: str) -> bool:
    return 1 <= len(name) <= 80


class NewCertification(Body):
    name: Annotated[str, StringConstraints(strip_whitespace=True), says(_cert_name, "Enter the certification name")]
    level: Annotated[str | None, text_up_to(80), BLANK_IS_NONE] = None
    year_earned: Annotated[
        int | None, says(lambda year: year >= 1950, "Enter the year you earned it"), says(_earned_this_year, "That year is in the future")
    ] = None
    expires_on: Annotated[str | None, text_up_to(), says(CERT_DATE, "Use a date like 2026-12-31")] = None
    proof_url: ProofUrl | None = None


class CertificationChanges(Body):
    name: Annotated[LeftOut[Annotated[str, StringConstraints(strip_whitespace=True)]], says(_cert_name, "Enter the certification name")] = None
    level: Annotated[str | None, text_up_to(80), BLANK_IS_NONE] = None
    year_earned: Annotated[
        int | None, says(lambda year: year >= 1950, "Enter the year you earned it"), says(_earned_this_year, "That year is in the future")
    ] = None
    expires_on: Annotated[str | None, text_up_to(), says(CERT_DATE, "Use a date like 2026-12-31")] = None
    proof_url: ProofUrl | None = None


class CourtDetails(Body):
    address: Annotated[str | None, text_up_to(200), BLANK_IS_NONE] = None
    notes: Annotated[str | None, text_up_to(500), BLANK_IS_NONE] = None
    booking_url: Annotated[str | None, text_up_to(), BLANK_IS_NONE, HTTPS] = None
    booking_note: Annotated[str | None, text_up_to(200), BLANK_IS_NONE] = None
    latitude: Annotated[float | None, Field(ge=-90, le=90)] = None
    longitude: Annotated[float | None, Field(ge=-180, le=180)] = None
    place_id: Annotated[str | None, text_up_to(255), BLANK_IS_NONE, Field(description="The Google Places ID for this court, if it has one.")] = None


class NewCourt(CourtDetails):
    name: CourtName
    active: bool = True


class CourtChanges(CourtDetails):
    name: LeftOut[CourtName] = None
    active: LeftOut[bool] = None


class CourtOrder(Body):
    court_ids: Annotated[list[str], Field(min_length=1, max_length=200)]


class HourBlock(Body):
    weekday: Annotated[int, Field(ge=0, le=6)]
    start_time: ClockTime
    end_time: ClockTime
    court_id: str | None = None


class SetHours(Body):
    hours: Annotated[list[HourBlock], Field(max_length=70)]
    gap_minutes: LeftOut[Annotated[int, Field(ge=0, le=175, multiple_of=5)]] = None


class NewTimeOff(Body):
    date: Day
    start_time: ClockTime
    end_time: ClockTime
    weekly: bool = False
    until: Day | None = None
    note: Annotated[str | None, text_up_to(200), BLANK_IS_NONE] = None


class SafetyCheck(Body):
    method: Literal["usta_safe_play", "background_check"]
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]


class SafetyReview(Body):
    approve: bool


class SetupCoaching(Body):
    offers_coaching: bool
    offers_hitting: bool

    @model_validator(mode="after")
    def _offer_something(self) -> Self:
        if not self.offers_coaching and not self.offers_hitting:
            raise Refusal("Choose coaching, hitting, or both")
        return self


SLUG = re.compile(r"[a-z0-9][a-z0-9-]{2,39}\Z", re.ASCII).fullmatch


class CoachSettingsChanges(Body):
    slug: Annotated[LeftOut[Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True)]], says(SLUG, "Use 3–40 letters, numbers, or dashes")] = None
    offers_coaching: LeftOut[bool] = None
    offers_hitting: LeftOut[bool] = None
    headline: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = None
    bio: Annotated[str | None, text_up_to(2000), BLANK_IS_NONE] = None
    role_label: Annotated[str | None, text_up_to(40), BLANK_IS_NONE] = None
    home_area: Annotated[str | None, text_up_to(120), BLANK_IS_NONE] = None
    timezone: Annotated[LeftOut[str], says(is_valid_time_zone, "Unknown time zone")] = None
    rate_private_cents: SessionPrice | None = None
    rate_junior_private_cents: SessionPrice | None = None
    rate_semi_private_cents: SessionPrice | None = None
    rate_group_cents: SessionPrice | None = None
    group_capacity: Annotated[int | None, Field(ge=2, le=40)] = None
    rate_hitting_cents: SessionPrice | None = None
    private_minutes: Annotated[int | None, Field(ge=15, le=240)] = None
    hitting_minutes: Annotated[int | None, Field(ge=15, le=240)] = None
    cancel_window_hours: LeftOut[Annotated[int, Field(ge=0, le=168)]] = None
    late_cancel_fee_pct: LeftOut[Annotated[int, Field(ge=0, le=100)]] = None
    no_show_fee_pct: LeftOut[Annotated[int, Field(ge=0, le=100)]] = None
    listed: LeftOut[bool] = None


class CoachPageChanges(Body):
    show_credentials: LeftOut[bool] = None
    show_upcoming: LeftOut[bool] = None
    hide_session_id: LeftOut[str] = None
    unhide_session_id: LeftOut[str] = None
    hide_event_id: LeftOut[str] = None
    unhide_event_id: LeftOut[str] = None
    hide_offering_id: LeftOut[str] = None
    unhide_offering_id: LeftOut[str] = None


class OfferingVisibilityBody(Body):
    visible: bool
