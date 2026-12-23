from typing import Annotated, Any, Literal

from pydantic import Field

from app.core.schemas import Input, IsoDate, Num, Opt, ProfileSlug, SameType, StrictInput, Text, blank_to_none, maximum, minimum, pattern, trim, whole

Role = Literal["private", "hitting"]


class AvailabilityDaysInput(Input):
    from_: IsoDate = Field(alias="from")
    to: IsoDate
    role: Opt[Role] = None
    chat_boundary: Any = None


class AvailabilityOpenInput(Input):
    slug: ProfileSlug
    role: Opt[Role] = None
    from_: Opt[IsoDate] = Field(default=None, alias="from")
    days: Opt[Annotated[int, Num(whole, minimum(1), maximum(42))]] = 42
    for_player_id: str | None = None


Instant = Annotated[str, Text(pattern(r"\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z\Z", "Use an ISO time ending in Z"))]


class SpanInput(Input):
    starts_at: Instant
    ends_at: Instant


class CourtDefault(Input):
    mode: Literal["default"]


class CourtExplicit(Input):
    mode: Literal["explicit"]
    court_id: Annotated[str, Text(minimum(1), maximum(100))]


class DateRange(Input):
    from_: IsoDate = Field(alias="from")
    to: IsoDate


class AvailabilityAddInput(Input):
    date: IsoDate
    starts_at: Instant
    ends_at: Instant
    recurrence: Literal["once", "weekly"]
    court: Annotated[CourtDefault | CourtExplicit, Field(discriminator="mode")]
    revision: Annotated[int, Num(whole, minimum(0))]
    role: Opt[Role] = None
    range: Opt[DateRange] = None


class AvailabilityEditInput(Input):
    occurrence_ref: Annotated[str, Text(minimum(3), maximum(200))]
    scope: Literal["once", "every_week"]
    visible: SpanInput
    next: SpanInput
    court: Annotated[CourtDefault | CourtExplicit, Field(discriminator="mode")]
    revision: Annotated[int, Num(whole, minimum(0))]
    role: Opt[Role] = None
    range: Opt[DateRange] = None


class AvailabilityGapInput(StrictInput):
    gap_minutes: Annotated[Literal[0, 15, 30], SameType()]
    revision: Annotated[int, Num(whole, minimum(0))]
    role: Opt[Role] = None
    range: Opt[DateRange] = None
    chat_boundary: Any = None


class AvailabilityRemoveInput(Input):
    occurrence_ref: Annotated[str, Text(minimum(3), maximum(200))]
    scope: Literal["once", "every_week"]
    visible: SpanInput
    revision: Annotated[int, Num(whole, minimum(0))]
    role: Opt[Role] = None
    range: Opt[DateRange] = None


class AvailabilityBlockInput(Input):
    date: IsoDate
    starts_at: Instant
    ends_at: Instant
    recurrence: Literal["once", "weekly"]
    until: IsoDate | None = None
    note: Annotated[str | None, Text(trim, maximum(200), blank_to_none, always=False)] = None
    revision: Annotated[int, Num(whole, minimum(0))]
    role: Opt[Role] = None
    range: Opt[DateRange] = None


class AvailabilitySlotQuoteInput(Input):
    slot_token: Annotated[str, Text(minimum(20), maximum(1200))]
