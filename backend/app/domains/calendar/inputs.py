from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal

from pydantic import Field

from app.core.issues import Issue
from app.core.schemas import Input, IsoDate, Num, Opt, RuledInput, StrictInput, Text, maximum, minimum, whole


class CalendarListInput(Input):
    from_: IsoDate = Field(alias="from")
    to: IsoDate
    timezone: Annotated[str | None, Text(maximum(64))] = None


class CalendarDaysInput(Input):
    from_: IsoDate = Field(alias="from")
    to: IsoDate


class CalendarWeeksInput(Input):
    from_: IsoDate = Field(alias="from")
    count: Annotated[int, Num(whole, minimum(1), maximum(26))] = 8
    week_start: Annotated[int, Num(whole, minimum(0), maximum(6))] = 0


class OfferingsTabInput(Input):
    kind: Literal["lessons", "hitting"]
    schedule: Literal["weekly", "once"] = "weekly"


class OfferingsAllInput(Input):
    kind: Literal["lessons", "hitting"]


class TodoItemInput(Input):
    item_id: Annotated[str, Text(minimum(1), maximum(200))]


class EveryoneCameInput(RuledInput):
    session_id: Opt[str] = None
    event_id: Opt[str] = None
    day_id: Opt[str] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        if bool(data.get("sessionId")) == bool(data.get("eventId") and data.get("dayId")):
            return [Issue("Send sessionId, or eventId and dayId.")]
        return []


class ProviderFeedInput(StrictInput):
    provider: Literal["google", "outlook"]


class EmptyStrictInput(StrictInput):
    pass
