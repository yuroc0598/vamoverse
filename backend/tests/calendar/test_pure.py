from datetime import UTC, datetime

import pytest

from app.core.errors import AppError
from app.domains.calendar.service.calendar_text import (
    compact_range,
    covered_ms,
    hours_text,
    kind_of,
    lesson_type_of,
    not_paid_text,
    plural,
    start_year_of,
    week_range_text,
    week_start_of,
    weekdays_text,
)
from app.domains.calendar.service.coach_week import check_range
from app.domains.calendar.service.coach_week_slots import daily_slots
from app.domains.calendar.service.list import valid_time_zone
from app.domains.todo.service.pending_cards import same_input
from app.domains.todo.service.todo_completion import changed_by_this_run


def dt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def test_daily_slots() -> None:
    assert daily_slots("07:00", 60, 2) == 2
    assert daily_slots("23:00", 60, 3) == 1
    assert daily_slots("22:30", 60, 4) == 2
    assert daily_slots("07:00", 60, 1) == 1
    assert daily_slots("09:00:00", 30, 10) == 10


def test_compact_range() -> None:
    assert compact_range("07:00", 120) == "7–9 AM"
    assert compact_range("16:00", 180) == "4–7 PM"
    assert compact_range("23:00", 60) == "11 PM–12 AM"
    assert compact_range("12:00", 60) == "12–1 PM"
    assert compact_range("11:30", 60) == "11:30 AM–12:30 PM"
    assert compact_range("00:00", 60) == "12–1 AM"
    assert compact_range("09:15", 45) == "9:15–10 AM"


def test_week_range_text() -> None:
    assert week_range_text("2026-12-20", "2026-12-26") == "Dec 20 – 26"
    assert week_range_text("2026-11-29", "2026-12-05") == "Nov 29 – Dec 5"
    assert week_range_text("2026-12-28", "2027-01-03") == "Dec 28 – Jan 3"


def test_hours_text() -> None:
    assert hours_text(0) is None
    assert hours_text(-5) is None
    assert hours_text(3600000) == "1 h on court"
    assert hours_text(5400000) == "1 h 30 min on court"
    assert hours_text(3600001) == "1 h on court"
    assert hours_text(900000) == "15 min on court"
    assert hours_text(4500000) == "1 h 15 min on court"
    assert hours_text(86400000) == "24 h on court"


def test_covered_ms() -> None:
    assert covered_ms([]) == 0
    one = [{"startsAt": dt("2026-01-01T00:00:00Z"), "endsAt": dt("2026-01-01T01:00:00Z")}]
    assert covered_ms(one) == 3600000
    assert (
        covered_ms(
            [
                {"startsAt": dt("2026-01-01T00:00:00Z"), "endsAt": dt("2026-01-01T02:00:00Z")},
                {"startsAt": dt("2026-01-01T01:00:00Z"), "endsAt": dt("2026-01-01T03:00:00Z")},
            ]
        )
        == 10800000
    )
    assert (
        covered_ms(
            [
                {"startsAt": dt("2026-01-01T03:00:00Z"), "endsAt": dt("2026-01-01T04:00:00Z")},
                {"startsAt": dt("2026-01-01T00:00:00Z"), "endsAt": dt("2026-01-01T01:00:00Z")},
            ]
        )
        == 7200000
    )
    assert covered_ms([{"startsAt": dt("2026-01-01T00:00:00Z"), "endsAt": dt("2026-01-01T00:00:00Z")}]) == 0


def test_week_start_of() -> None:
    assert week_start_of("2026-12-22", 0) == "2026-12-20"
    assert week_start_of("2026-12-22", 1) == "2026-12-21"
    assert week_start_of("2026-12-20", 0) == "2026-12-20"


def test_small_helpers() -> None:
    assert plural(1, "lesson", "lessons") == "1 lesson"
    assert plural(3, "lesson", "lessons") == "3 lessons"
    assert kind_of("group") == "group_lesson"
    assert kind_of("hitting") == "hitting"
    assert kind_of("private") == "lesson"
    assert kind_of("semi_private") == "lesson"
    assert not_paid_text(None) is None
    assert not_paid_text(set()) is None
    assert not_paid_text({"a"}) == "1 hasn’t paid"
    assert not_paid_text({"a", "b"}) == "2 haven’t paid"
    assert start_year_of("2026-12-22") == 2026
    assert start_year_of("nope") is None
    assert lesson_type_of("private") == "private"
    assert lesson_type_of("semi_private") == "group"
    assert lesson_type_of("group") == "group"
    assert lesson_type_of("hitting") is None
    assert weekdays_text([0]) == "Sundays"
    assert weekdays_text([0, 1, 2, 3, 4, 5, 6]) == "Every day"
    assert weekdays_text([1, 3]) == "Mon, Wed"


def test_valid_time_zone() -> None:
    assert valid_time_zone("America/Los_Angeles") == "America/Los_Angeles"
    assert valid_time_zone(None) is None
    assert valid_time_zone("") is None
    assert valid_time_zone("Mars/Olympus") is None


def test_check_range() -> None:
    assert check_range("2026-12-22", "2026-12-22") == 1
    assert check_range("2026-12-22", "2027-01-01") == 11
    with pytest.raises(AppError) as error:
        check_range("2026-12-23", "2026-12-22")
    assert error.value.code == "bad_request"
    assert error.value.reason == "range_invalid"
    with pytest.raises(AppError):
        check_range("2026-01-01", "2027-01-01")


def test_same_input() -> None:
    assert same_input(None, {}) is False
    assert same_input({}, {}) is False
    assert same_input({"bookingId": "b1", "method": "cash"}, {"bookingId": "b1"}) is True
    assert same_input({"bookingId": "b1"}, {"bookingId": "b2"}) is False
    assert same_input({"token": "t"}, {}) is False


def test_changed_by_this_run() -> None:
    assert changed_by_this_run("money.claimAnswer", {"message": "Already answered."}) is False
    assert changed_by_this_run("money.claimAnswer", {"message": "Recorded."}) is True
    assert changed_by_this_run("attendance.everyoneCame", {"marked": 2, "message": "Saved attendance · Everyone came. Open it in Done to change it."}) is True
    assert changed_by_this_run("attendance.everyoneCame", {"marked": 0, "message": "Everyone was already marked."}) is False
    assert changed_by_this_run("attendance.everyoneCame", {"marked": 0, "message": "No one was booked."}) is False
    assert changed_by_this_run("bookings.approve", {}) is True
    assert changed_by_this_run("bookings.approve", None) is True


def test_utc_shapes() -> None:
    assert dt("2026-01-01T00:00:00Z").tzinfo == UTC


def test_same_input_strict() -> None:
    assert same_input({"got": True}, {"got": 1}) is False
    assert same_input({"got": 1}, {"got": True}) is False
    assert same_input({"a": None}, {}) is False
    assert same_input({"a": 1}, {"a": 1.0}) is True
    assert same_input({"a": "x"}, {"a": "x", "b": 1}) is True


def test_everybody_absent_is_a_change_too() -> None:
    assert changed_by_this_run("attendance.everyoneCame", {"marked": 0, "message": "Saved attendance · 0 of 1 came. Open it in Done to change it."}) is True


def test_feed_fold_and_stamp() -> None:
    from app.domains.calendar.service.feed import fold, render_feed, stamp

    assert stamp(dt("2026-06-01T18:00:00.000Z")) == "20260601T180000Z"
    assert fold("A" * 73) == "A" * 73
    assert fold("A" * 74).split("\r\n") == ["A" * 73, " A"]
    assert fold("SUMMARY:" + "T" * 70 + "😀" + "T" * 10).split("\r\n") == ["SUMMARY:" + "T" * 65, " " + "T" * 5 + "😀" + "T" * 10]
    item = {"uid": "u", "title": "😀" * 5 + "T" * 100, "startsAt": dt("2026-06-01T18:00:00.000Z"), "endsAt": dt("2026-06-01T19:00:00.000Z")}
    item = {**item, "cancelled": False, "location": None, "description": "d", "url": "https://vamoverse.app/x"}
    out = render_feed([item], "N")
    summaries = [line for line in out.split("\r\n") if line.startswith(("SUMMARY", " "))][:2]
    assert summaries == ["SUMMARY:" + "😀" * 5 + "T" * 55, " " + "T" * 45]
