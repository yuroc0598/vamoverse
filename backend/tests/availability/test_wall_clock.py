from datetime import datetime

import pytest

from app.core import clock
from app.domains.availability.service.wall import ambiguous_offset, day_bounds, wall_to_instant

NY = "America/New_York"
BERLIN = "Europe/Berlin"
SYDNEY = "Australia/Sydney"


def at(date: str, time: str, zone: str) -> str:
    return clock.iso(wall_to_instant(date, time, zone))


@pytest.mark.parametrize(
    ("date", "time", "zone", "want"),
    [
        ("2026-03-08", "01:59", NY, "2026-03-08T06:59:00.000Z"),
        ("2026-03-08", "02:00", NY, "2026-03-08T07:00:00.000Z"),
        ("2026-03-08", "02:30", NY, "2026-03-08T07:00:00.000Z"),
        ("2026-03-08", "03:00", NY, "2026-03-08T07:00:00.000Z"),
        ("2026-03-29", "02:30", BERLIN, "2026-03-29T01:00:00.000Z"),
        ("2026-10-04", "02:30", SYDNEY, "2026-10-03T16:00:00.000Z"),
    ],
)
def test_spring_forward_gap_clamps_to_transition(date: str, time: str, zone: str, want: str) -> None:
    assert at(date, time, zone) == want


@pytest.mark.parametrize(
    ("date", "time", "zone", "want"),
    [
        ("2026-11-01", "01:00", NY, "2026-11-01T05:00:00.000Z"),
        ("2026-11-01", "01:30", NY, "2026-11-01T05:30:00.000Z"),
        ("2026-11-01", "02:00", NY, "2026-11-01T07:00:00.000Z"),
        ("2026-10-25", "02:30", BERLIN, "2026-10-25T00:30:00.000Z"),
        ("2026-10-25", "03:00", BERLIN, "2026-10-25T02:00:00.000Z"),
        ("2026-04-05", "02:30", SYDNEY, "2026-04-04T15:30:00.000Z"),
        ("2026-06-01", "09:00", NY, "2026-06-01T13:00:00.000Z"),
        ("2026-01-15", "09:00", NY, "2026-01-15T14:00:00.000Z"),
    ],
)
def test_fall_back_takes_first_occurrence(date: str, time: str, zone: str, want: str) -> None:
    assert at(date, time, zone) == want


@pytest.mark.parametrize(
    ("date", "a", "b", "want"),
    [
        ("2026-03-08", "01:00", "04:00", 120),
        ("2026-11-01", "00:00", "03:00", 240),
        ("2026-11-01", "01:00", "02:00", 120),
        ("2026-06-01", "01:00", "04:00", 180),
        ("2026-03-08", "09:00", "17:00", 480),
    ],
)
def test_wall_spans_count_real_minutes(date: str, a: str, b: str, want: int) -> None:
    span = wall_to_instant(date, b, NY) - wall_to_instant(date, a, NY)
    assert span.total_seconds() // 60 == want


@pytest.mark.parametrize(("date", "want"), [("2026-03-08", 23), ("2026-11-01", 25), ("2026-06-01", 24)])
def test_day_bounds_give_23_24_25_hour_days(date: str, want: int) -> None:
    bounds = day_bounds(date, NY)
    assert (bounds["endsAt"] - bounds["startsAt"]).total_seconds() // 3600 == want


def ms(iso: str) -> float:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000


@pytest.mark.parametrize(
    ("iso", "zone", "want"),
    [
        ("2026-11-01T05:30:00Z", NY, "-04:00"),
        ("2026-11-01T06:30:00Z", NY, "-05:00"),
        ("2026-11-01T07:30:00Z", NY, None),
        ("2026-11-01T04:30:00Z", NY, None),
        ("2026-03-08T06:30:00Z", NY, None),
        ("2026-06-01T13:00:00Z", NY, None),
        ("2026-10-25T00:30:00Z", BERLIN, "+02:00"),
        ("2026-10-25T01:30:00Z", BERLIN, "+01:00"),
    ],
)
def test_ambiguous_offset_only_on_repeated_times(iso: str, zone: str, want: str | None) -> None:
    assert ambiguous_offset(ms(iso), zone) == want
