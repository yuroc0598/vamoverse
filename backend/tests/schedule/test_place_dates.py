from datetime import datetime, timedelta
from typing import Any

import pytest

from app.domains.schedule.service.offering_dates import place_dates
from app.domains.schedule.service.recurrence import expand
from app.shared import time as ttime

LA = "America/Los_Angeles"
WEEK = {"Mon": "2027-01-04", "Tue": "2027-01-05", "Wed": "2027-01-06", "Thu": "2027-01-07", "Fri": "2027-01-08", "Sat": "2027-01-09", "Sun": "2027-01-10"}
NUMBER = {name: ttime.weekday_of(day) for name, day in WEEK.items()}
SUNDAY = ttime.zoned_to_utc("2027-01-03", "12:00", LA)


def _class(days: str | None, time: str = "18:00", **changes: Any) -> Any:
    weekdays = sorted(NUMBER[name] for name in days.split()) if days else None
    once = {"timezone": LA, "startDate": WEEK["Mon"], "endDate": None, "startTime": time, "durationMinutes": 60, "slotsPerDay": 1, "repeatEveryWeeks": 1}
    return {**once, "repeatWeekdays": weekdays, **changes}


def _at(day: str, time: str) -> datetime:
    return ttime.zoned_to_utc(WEEK.get(day, day), time, LA)


def _date(name: str, day: str, time: str = "18:00", first: str | None = None, booked: bool = True, minutes: int = 60) -> Any:
    start = _at(day, time)
    original = _at(first, "18:00") if first else None
    return {
        "id": name,
        "startsAt": start,
        "endsAt": start + timedelta(minutes=minutes),
        "originalStartsAt": original,
        "detached": bool(first),
        "booked": booked,
    }


def _placed(current: Any, new: Any, dates: list[Any], now: datetime = SUNDAY) -> dict[str, str]:
    skipped = {str(ttime.zoned_parts(date["originalStartsAt"], LA)["date"]) for date in dates if date["originalStartsAt"]}
    slots = [slot for slot in expand(new, "2027-01-03", "2027-01-31") if slot["startsAt"] > now]
    free = [slot for slot in slots if ttime.zoned_parts(slot["startsAt"], LA)["date"] not in skipped]
    dates.sort(key=lambda date: date["startsAt"])
    name = {day: short for short, day in WEEK.items()}

    def _said(date: Any) -> str:
        at = ttime.zoned_parts(date["startsAt"], LA)
        return f"{name.get(str(at['date']), at['date'])} {at['time']}"

    return {id: _said(date) for id, date in place_dates(current, new, free, dates, now).placed.items()}


@pytest.mark.parametrize(
    "was,now,booked,moves",
    [
        ("Tue Thu", "Tue Thu", "Tue Thu", {"Tue": "Tue", "Thu": "Thu"}),
        ("Tue Sun", "Tue Sun", "Tue Sun", {"Tue": "Tue", "Sun": "Sun"}),
        ("Tue Thu", "Thu", "Tue Thu", {"Thu": "Thu"}),
        ("Tue Thu", "Tue", "Tue Thu", {"Tue": "Tue"}),
        ("Tue Thu", "Thu", "Tue", {"Tue": "Thu"}),
        ("Mon Wed Fri", "Wed Fri", "Mon Wed Fri", {"Wed": "Wed", "Fri": "Fri"}),
        ("Thu", "Tue Thu", "Thu", {"Thu": "Thu"}),
        ("Tue Thu", "Thu Sat", "Tue Thu", {"Tue": "Sat", "Thu": "Thu"}),
        ("Tue Thu", "Thu Sat", "Tue", {"Tue": "Sat"}),
        ("Tue Thu", "Mon Wed", "Tue Thu", {"Tue": "Mon", "Thu": "Wed"}),
        ("Tue Thu", "Mon Wed", "Thu", {"Thu": "Wed"}),
        ("Sat Sun", "Mon Tue", "Sat Sun", {"Sat": "Mon", "Sun": "Tue"}),
        ("Tue Thu", "Tue Thu", "Tue Fri", {"Tue": "Tue", "Fri": "Fri"}),
        ("Tue Thu", "Wed", "Tue Thu", {"Tue": "Wed"}),
    ],
)
@pytest.mark.parametrize("time", ["18:00", "19:00"], ids=["same time", "new time"])
def test_who_keeps_the_day_and_who_moves(was: str, now: str, booked: str, moves: dict[str, str], time: str) -> None:
    placed = _placed(_class(was), _class(now, time), [_date(name, name) for name in booked.split()])
    assert placed == {name: f"{day} {time}" for name, day in moves.items()}


@pytest.mark.parametrize(
    "new,date,after",
    [
        (_class("Tue Thu"), _date("Ann", "Thu", "09:00", first="Thu"), "Thu 09:00"),
        (_class("Tue Thu"), _date("Ann", "Wed", first="Thu"), "Wed 18:00"),
        (_class("Thu", "19:00"), _date("Ann", "Wed", first="Thu"), "Wed 19:00"),
        (_class("Thu", "19:00"), _date("Ann", "Thu", "09:00", first="Thu"), "Thu 19:00"),
        (_class("Tue"), _date("Ann", "Wed", first="Thu"), "Tue 18:00"),
        (_class("Tue"), _date("Ann", "Thu", "09:00", first="Thu"), "Tue 09:00"),
        (_class("Tue", "19:00"), _date("Ann", "Thu", "09:00", first="Thu"), "Tue 19:00"),
        (_class("Tue"), _date("Ann", "2027-01-13", first="Thu"), "Tue 18:00"),
        (_class("Tue Thu"), _date("Ann", "Wed", "09:00", first="Thu", booked=False), "Wed 09:00"),
    ],
)
def test_a_date_the_coach_changed_alone_takes_only_what_changes_for_every_date(new: Any, date: Any, after: str) -> None:
    assert _placed(_class("Thu"), new, [date]) == {"Ann": after}


def test_a_date_that_was_moved_to_the_next_week_stays_there_and_goes_on_there_when_its_week_is_over() -> None:
    late = ttime.zoned_to_utc("2027-01-08", "12:00", LA)
    assert _placed(_class("Thu"), _class("Tue Thu"), [_date("Ann", "2027-01-13", first="Thu")]) == {"Ann": "2027-01-13 18:00"}
    assert _placed(_class("Thu"), _class("Tue"), [_date("Ann", "2027-01-13", first="Thu")], late) == {"Ann": "2027-01-12 18:00"}


def test_a_date_with_nobody_on_it_gives_way_but_stays_when_nobody_needs_its_day() -> None:
    ann, empty = _date("Ann", "Tue"), _date("empty", "Thu", booked=False)
    assert _placed(_class("Tue Thu"), _class("Thu"), [ann, empty]) == {"Ann": "Thu 18:00"}
    assert _placed(_class("Tue Thu"), _class("Tue Thu", "19:00"), [ann, empty]) == {"Ann": "Tue 19:00", "empty": "Thu 19:00"}
    assert _placed(_class("Tue Thu"), _class("Tue"), [empty]) == {}


def test_two_dates_on_a_day_keep_their_places_and_a_new_time_goes_to_the_one_with_people() -> None:
    usual, moved = _date("usual", "Tue"), _date("moved", "Tue", "09:00", first="Thu")
    more = _class("Tue Thu Sat")
    assert _placed(_class("Tue Thu"), more, [usual, moved]) == {"usual": "Tue 18:00", "moved": "Tue 09:00"}
    assert _placed(_class("Tue Thu"), _class("Thu Sat"), [usual, moved]) == {"usual": "Sat 18:00", "moved": "Tue 09:00"}
    late = _class("Tue Thu", "19:00")
    empty = {"booked": False}
    assert _placed(_class("Tue Thu"), late, [usual, {**moved, **empty}]) == {"usual": "Tue 19:00"}
    assert _placed(_class("Tue Thu"), late, [{**usual, **empty}, moved]) == {"moved": "Tue 19:00"}
    assert _placed(_class("Tue Thu"), late, [{**usual, **empty}, {**moved, **empty}]) == {"usual": "Tue 19:00"}
    assert _placed(_class("Tue Thu"), late, [usual, moved]) == {"usual": "Tue 19:00", "moved": "Tue 09:00"}


def test_a_date_that_was_moved_alone_onto_a_day_of_the_new_class_stays_there() -> None:
    moved = _date("moved", "Tue", "09:00", first="Thu")
    assert _placed(_class("Tue Thu"), _class("Tue"), [_date("Ann", "Tue"), moved]) == {"Ann": "Tue 18:00", "moved": "Tue 09:00"}
    assert _placed(_class("Thu"), _class("Tue"), [moved, _date("Bob", "2027-01-14")]) == {"moved": "Tue 09:00", "Bob": "2027-01-12 18:00"}


def test_a_day_that_only_holds_a_date_from_another_day_is_still_free_for_people() -> None:
    dates = [_date("Ann", "Tue"), _date("moved", "Sat", "09:00", first="Thu")]
    assert _placed(_class("Tue Thu"), _class("Thu Sat"), dates) == {"Ann": "Sat 18:00", "moved": "Sat 09:00"}
    empty = _date("empty", "Sat", first="Thu", booked=False)
    assert _placed(_class("Tue Thu"), _class("Thu Sat"), [_date("Ann", "Tue"), empty]) == {"Ann": "Sat 18:00"}


def test_dates_that_were_added_or_that_run_at_another_time_take_only_what_changes() -> None:
    added = _date("added", "Sat")
    assert _placed(_class("Tue"), _class("Tue", "19:00"), [added]) == {"added": "Sat 19:00"}
    assert _placed(_class("Tue"), _class("Tue Thu"), [_date("early", "Tue", "17:00"), added]) == {"early": "Tue 17:00", "added": "Sat 18:00"}
    once = _class(None, startDate=WEEK["Mon"])
    singles = [_date("first", "Mon"), _date("second", "Wed"), _date("third", "Fri")]
    after = {"first": "Mon 19:00", "second": "Wed 19:00", "third": "Fri 19:00"}
    assert _placed(once, _class(None, "19:00", startDate=WEEK["Mon"]), singles) == after


def test_only_the_length_changes_and_a_date_keeps_its_own_time_and_its_own_length() -> None:
    dates = [_date("Ann", "Thu", "09:00", first="Thu"), _date("Bob", "2027-01-14", minutes=90)]
    longer = place_dates(_class("Thu"), _class("Thu", durationMinutes=45), [], dates, SUNDAY).placed
    assert {id: (date["startsAt"], date["endsAt"] - date["startsAt"]) for id, date in longer.items()} == {
        "Ann": (_at("Thu", "09:00"), timedelta(minutes=45)),
        "Bob": (_at("2027-01-14", "18:00"), timedelta(minutes=45)),
    }
    later = place_dates(_class("Thu"), _class("Thu", "19:00"), [], dates, SUNDAY).placed
    assert later["Bob"]["endsAt"] - later["Bob"]["startsAt"] == timedelta(minutes=90)


def test_a_date_keeps_its_time_when_the_new_one_has_passed_or_is_taken_that_day() -> None:
    dates = [_date("regular", "Thu"), _date("extra", "Thu", "20:00", first="Tue")]
    kept = place_dates(_class("Tue Thu"), _class("Tue Thu", "20:00"), [], dates, SUNDAY)
    assert ({id: date["startsAt"] for id, date in kept.placed.items()}, kept.stuck) == (
        {"regular": _at("Thu", "18:00"), "extra": _at("Thu", "20:00")},
        {"regular": _at("Thu", "20:00")},
    )
    noon = _at("Thu", "12:00")
    today = place_dates(_class("Thu"), _class("Thu", "10:00"), [], [_date("Ann", "Thu")], noon)
    assert (today.placed["Ann"]["startsAt"], today.stuck) == (_at("Thu", "18:00"), {"Ann": _at("Thu", "10:00")})


def test_a_class_of_one_date_and_a_weekly_class_become_each_other() -> None:
    both = [_date("Ann", "Tue"), _date("Bob", "Thu")]
    assert _placed(_class("Tue Thu"), _class(None, startDate="2027-01-20"), both) == {"Ann": "2027-01-20 18:00"}
    assert _placed(_class("Tue Thu"), _class(None, startDate=WEEK["Thu"]), both) == {"Bob": "Thu 18:00"}
    once = _class(None, startDate=WEEK["Tue"])
    assert _placed(once, _class("Thu", startDate=WEEK["Thu"]), [_date("Ann", "Tue")]) == {"Ann": "Thu 18:00"}
    assert _placed(once, _class("Thu", startDate="2027-01-21"), [_date("Ann", "Tue")]) == {"Ann": "2027-01-21 18:00"}
    assert _placed(once, _class(None, "19:00", startDate=WEEK["Tue"]), [_date("Ann", "Wed", "09:00", first="Tue")]) == {"Ann": "Wed 19:00"}


def test_dates_outside_the_first_and_the_last_day_of_the_class_go() -> None:
    dates = [_date("Ann", "Tue"), _date("Bob", "2027-01-12"), _date("Cal", "2027-01-19"), _date("late", "2027-01-16", first="2027-01-12")]
    assert _placed(_class("Tue"), _class("Tue", "19:00", startDate="2027-01-12", endDate="2027-01-15"), dates) == {"Bob": "2027-01-12 19:00"}
    after_the_end = _date("late", "2027-01-16", first="2027-01-12")
    ends = {"endDate": "2027-01-15"}
    assert _placed(_class("Tue", **ends), _class("Tue", "19:00", **ends), [after_the_end]) == {"late": "2027-01-16 19:00"}
