from collections.abc import Mapping
from typing import Annotated, Any, Literal

from app.core.issues import Issue
from app.core.schemas import (
    DATE,
    Input,
    Items,
    Num,
    Opt,
    RuledInput,
    Text,
    maximum,
    minimum,
    pattern,
    rule,
    trim,
    whole,
)
from app.domains.find.dates import FIND_MAX_RANGE_DAYS
from app.domains.find.dates import day_ordinal as _day_ordinal

FindDate = Annotated[str, Text(pattern(rf"\A{DATE}\Z"), rule(lambda v: not v.startswith("0000-"), "Use a date in year 0001 or later."))]

Area = Opt[Annotated[str, Text(trim, maximum(80))]]


class FindInput(Input):
    type: Literal["coaching", "hitting", "any"] = "any"
    area: Area = None
    query: Area = None


class FindSearchInput(RuledInput):
    what: Opt[Annotated[list[Literal["private", "semi_private", "group", "hitting", "camp", "tournament"]], Items(maximum(6))]] = None
    for_player_id: str | None = None
    audience: Opt[Literal["adults", "kids"]] = None
    match_level: Opt[bool] = True
    days: Opt[Annotated[list[Annotated[int, Num(whole, minimum(0), maximum(6))]], Items(maximum(7))]] = None
    times: Opt[Annotated[list[Literal["morning", "afternoon", "evening"]], Items(maximum(3))]] = None
    q: Area = None
    area: Area = None
    max_price_cents: Opt[Annotated[int, Num(whole, minimum(0), maximum(1_000_000))]] = None
    min_price_cents: Opt[Annotated[int, Num(whole, minimum(0), maximum(1_000_000))]] = None
    date_from: Opt[FindDate] = None
    date_to: Opt[FindDate] = None
    time_from_minutes: Opt[Annotated[int, Num(whole, minimum(0), maximum(1439))]] = None
    time_to_minutes: Opt[Annotated[int, Num(whole, minimum(0), maximum(1439))]] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> list[Issue]:
        return _range_issues(data)


def _range_issues(data: Mapping[str, Any]) -> list[Issue]:
    issues: list[Issue] = []
    date_from_given = "dateFrom" in data
    date_to_given = "dateTo" in data
    date_from = data.get("dateFrom")
    date_to = data.get("dateTo")
    if date_from_given != date_to_given:
        issues.append(Issue("Send both dates or neither.", ("dateFrom",), {"reason": "invalid_range"}))
    elif date_from_given and date_to_given and date_from is not None and date_to is not None:
        if date_to < date_from:
            issues.append(Issue("The end date is before the start date.", ("dateTo",), {"reason": "invalid_range"}))
        else:
            start, end = _day_ordinal(date_from), _day_ordinal(date_to)
            if start is not None and end is not None and end - start > FIND_MAX_RANGE_DAYS:
                issues.append(Issue(f"Pick up to {FIND_MAX_RANGE_DAYS} days.", ("dateTo",), {"reason": "invalid_range"}))
    time_from_given = "timeFromMinutes" in data
    time_to_given = "timeToMinutes" in data
    time_from = data.get("timeFromMinutes")
    time_to = data.get("timeToMinutes")
    if time_from_given != time_to_given:
        issues.append(Issue("Send both times or neither.", ("timeFromMinutes",), {"reason": "invalid_range"}))
    elif time_from_given and time_to_given and time_from is not None and time_to is not None and time_to < time_from:
        issues.append(Issue("The end time is before the start time.", ("timeToMinutes",), {"reason": "invalid_range"}))
    min_price = data.get("minPriceCents")
    max_price = data.get("maxPriceCents")
    if min_price is not None and max_price is not None and min_price > max_price:
        issues.append(Issue("The lowest price is above the highest.", ("minPriceCents",), {"reason": "invalid_range"}))
    return issues


class PlayersSearch(Input):
    query: Annotated[str, Text(maximum(80))]
    adult_only: Opt[bool] = None
    role: Opt[Literal["coach", "hitter", "player"]] = None
    level: Opt[Literal["low", "high"]] = None
    area: Area = None
    near_miles: Opt[Annotated[float, Num(minimum(1), maximum(200))]] = None
    limit: Opt[Annotated[int, Num(whole, minimum(1), maximum(50))]] = None


class PlayerById(Input):
    user_id: Annotated[str, Text(minimum(1), maximum(80))]


class ProviderSlug(Input):
    slug: Annotated[str, Text(minimum(1), maximum(40))]
