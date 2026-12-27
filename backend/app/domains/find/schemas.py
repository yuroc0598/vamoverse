from typing import Annotated, Literal, Self

from pydantic import Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import Day, LeftOut, Refusal, says
from app.domains.find.dates import FIND_MAX_RANGE_DAYS, day_ordinal

AreaText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]
FindDay = Annotated[Day, says(lambda value: not value.startswith("0000-"), "Use a date in year 0001 or later.")]
Kind = Literal["private", "semi_private", "group", "hitting", "camp", "tournament"]
DayNumber = Annotated[int, Field(ge=0, le=6)]
Price = Annotated[int, Field(ge=0, le=1_000_000)]
Minute = Annotated[int, Field(ge=0, le=1439)]


class PeopleQuery(Body):
    query: Annotated[str, Field(max_length=80, description="A name, @username or full phone number. Empty is the default list.")]
    adult_only: LeftOut[Annotated[bool, Field(description="On: leave out juniors.")]] = None
    role: LeftOut[Annotated[Literal["coach", "hitter", "player"], Field(description="Only coaches, only hitting partners, or only players.")]] = None
    level: LeftOut[Annotated[Literal["low", "high", "mine"], Field(description="Lower-rated, higher-rated, or your own level.")]] = None
    level_scale: LeftOut[Annotated[Literal["ntrp", "utr"], Field(description="With level mine: the scale to match on. Needs levelValue too.")]] = None
    level_value: LeftOut[Annotated[float, Field(description="With level mine: the rating to match on. Needs levelScale too.")]] = None
    area: LeftOut[Annotated[AreaText, Field(description="Only players from this town or club.")]] = None
    near_miles: LeftOut[Annotated[float, Field(ge=1, le=200, description="Only players within this many miles of your town.")]] = None
    limit: LeftOut[Annotated[int, Field(ge=1, le=50, description="How many to show.")]] = None

    @model_validator(mode="after")
    def _level_pair(self) -> Self:
        if ("level_scale" in self.model_fields_set) != ("level_value" in self.model_fields_set):
            raise Refusal("Send both levelScale and levelValue or neither.", "invalid_range")
        return self


class FindQuery(Body):
    what: LeftOut[Annotated[list[Kind], Field(max_length=6, description="Lesson kinds to show. Left out means everything with an opening.")]] = None
    for_player_id: Annotated[str | None, Field(description="One of your managed players to fit for, null for none, left out for yourself.")] = None
    audience: LeftOut[Annotated[Literal["adults", "kids"], Field(description="Only lessons open to adults, or only lessons open to juniors.")]] = None
    match_level: LeftOut[Annotated[bool, Field(description="On: only what fits that player's rating. Off: everything, marked for the coach to OK.")]] = True
    days: LeftOut[Annotated[list[DayNumber], Field(max_length=7, description="Weekdays, 0 for Sunday through 6 for Saturday.")]] = None
    times: LeftOut[
        Annotated[list[Literal["morning", "afternoon", "evening"]], Field(max_length=3, description="Mornings, afternoons or evenings, own timezone.")]
    ] = None
    q: LeftOut[Annotated[AreaText, Field(description="A name, club or area to look for.")]] = None
    area: LeftOut[Annotated[AreaText, Field(description="A neighbourhood, club or town to look in.")]] = None
    max_price_cents: LeftOut[Annotated[Price, Field(description="The most to pay, in cents. Events use their from-price.")]] = None
    min_price_cents: LeftOut[Annotated[Price, Field(description="The least to pay, in cents.")]] = None
    date_from: LeftOut[Annotated[FindDay, Field(description="First local date. Needs dateTo too.")]] = None
    date_to: LeftOut[Annotated[FindDay, Field(description="Last local date, at most 90 days after dateFrom. Needs dateFrom too.")]] = None
    time_from_minutes: LeftOut[Annotated[Minute, Field(description="Earliest start, minutes after midnight. Needs timeToMinutes too.")]] = None
    time_to_minutes: LeftOut[Annotated[Minute, Field(description="Latest start, minutes after midnight. Needs timeFromMinutes too.")]] = None

    @model_validator(mode="after")
    def _ranges(self) -> Self:
        given = self.model_fields_set
        if ("date_from" in given) != ("date_to" in given):
            raise Refusal("Send both dates or neither.", "invalid_range")
        if self.date_from is not None and self.date_to is not None:
            if self.date_to < self.date_from:
                raise Refusal("The end date is before the start date.", "invalid_range")
            start, end = day_ordinal(self.date_from), day_ordinal(self.date_to)
            if start is not None and end is not None and end - start > FIND_MAX_RANGE_DAYS:
                raise Refusal(f"Pick up to {FIND_MAX_RANGE_DAYS} days.", "invalid_range")
        if ("time_from_minutes" in given) != ("time_to_minutes" in given):
            raise Refusal("Send both times or neither.", "invalid_range")
        if self.time_from_minutes is not None and self.time_to_minutes is not None and self.time_to_minutes < self.time_from_minutes:
            raise Refusal("The end time is before the start time.", "invalid_range")
        if self.min_price_cents is not None and self.max_price_cents is not None and self.min_price_cents > self.max_price_cents:
            raise Refusal("The lowest price is above the highest.", "invalid_range")
        return self
