import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, Day, LeftOut, says, text_up_to

Role = Literal["private", "hitting"]


REVISION = "The revision from your last availability read. A stale one is refused so two devices cannot overwrite each other."
ROLE = "Private lessons or paid hitting. Leave it out for both."
RANGE = "For a weekly time, the first and last week the change covers. Leave it out for every week."


class SlotQuoteAsk(Body):
    slot_token: Annotated[
        str,
        StringConstraints(min_length=20, max_length=1200),
        Field(description="The slot token from an open-times day. It names the coach, day and time you asked about."),
    ]


InstantText = Annotated[str, says(re.compile(r"\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z\Z", re.ASCII).search, "Use an ISO time ending in Z")]


class Span(Body):
    starts_at: Annotated[InstantText, Field(description="The start, as an ISO time ending in Z.")]
    ends_at: Annotated[InstantText, Field(description="The end, as an ISO time ending in Z.")]


class CourtDefault(Body):
    mode: Literal["default"]


class CourtExplicit(Body):
    mode: Literal["explicit"]
    court_id: Annotated[
        str, StringConstraints(min_length=1, max_length=100), Field(description="The court's id, from the courts list in your availability read.")
    ]


Court = Annotated[CourtDefault | CourtExplicit, Field(discriminator="mode")]


class DateRange(Body):
    from_: Annotated[Day, Field(alias="from", description="The first date the change covers, like 2026-12-31.")]
    to: Annotated[Day, Field(description="The last date the change covers, like 2026-12-31.")]


class AvailabilityAdd(Body):
    date: Annotated[Day, Field(description="The day, like 2026-12-31.")]
    starts_at: Annotated[InstantText, Field(description="The start, as an ISO time ending in Z.")]
    ends_at: Annotated[InstantText, Field(description="The end, as an ISO time ending in Z.")]
    recurrence: Annotated[Literal["once", "weekly"], Field(description="Once makes one time, weekly repeats it every week.")]
    court: Annotated[Court, Field(description="Where it happens: default keeps the court's usual place, explicit names a court by its id.")]
    revision: Annotated[int, Field(ge=0, description=REVISION)]
    role: Annotated[LeftOut[Role], Field(description=ROLE)] = None
    range: Annotated[LeftOut[DateRange], Field(description=RANGE)] = None


class AvailabilityEditBody(Body):
    scope: Annotated[Literal["once", "every_week"], Field(description="Once changes only this day, every_week changes the whole series.")]
    visible: Annotated[Span, Field(description="The part players can see and book.")]
    next: Annotated[Span, Field(description="The new time you move it to.")]
    court: Annotated[Court, Field(description="Where it happens: default keeps the court's usual place, explicit names a court by its id.")]
    revision: Annotated[int, Field(ge=0, description=REVISION)]
    role: Annotated[LeftOut[Role], Field(description=ROLE)] = None
    range: Annotated[LeftOut[DateRange], Field(description=RANGE)] = None


class AvailabilityRemoveBody(Body):
    scope: Annotated[Literal["once", "every_week"], Field(description="Once removes only this day, every_week removes the whole series.")]
    visible: Annotated[Span, Field(description="The part to take away from what players can see and book.")]
    revision: Annotated[int, Field(ge=0, description=REVISION)]
    role: Annotated[LeftOut[Role], Field(description=ROLE)] = None
    range: Annotated[LeftOut[DateRange], Field(description=RANGE)] = None


class AvailabilityBlock(Body):
    date: Annotated[Day, Field(description="The day it starts, like 2026-12-31.")]
    starts_at: Annotated[InstantText, Field(description="The start, as an ISO time ending in Z.")]
    ends_at: Annotated[InstantText, Field(description="The end, as an ISO time ending in Z.")]
    recurrence: Annotated[Literal["once", "weekly"], Field(description="Once blocks one day, weekly repeats the block every week.")]
    until: Annotated[Day | None, Field(description="The last day a weekly block repeats to, at least one week out. Leave it out for a single day.")] = None
    note: Annotated[str | None, text_up_to(200), BLANK_IS_NONE, Field(description="A note to yourself, like Dentist.")] = None
    revision: Annotated[int, Field(ge=0, description=REVISION)]
    role: Annotated[LeftOut[Role], Field(description=ROLE)] = None
    range: Annotated[LeftOut[DateRange], Field(description=RANGE)] = None


class AvailabilityGap(Body):
    gap_minutes: Annotated[int, Field(ge=0, le=175, multiple_of=5, description="The break you keep between lessons, in minutes.")]
    revision: Annotated[int, Field(ge=0, description=REVISION)]
    role: Annotated[LeftOut[Role], Field(description=ROLE)] = None
    range: Annotated[LeftOut[DateRange], Field(description=RANGE)] = None
