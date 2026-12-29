from datetime import UTC, datetime

from app.shared.time import long_generic_name, range_bounds


def test_civil_dates_span_whole_days_in_the_zone() -> None:
    start, end = range_bounds("2026-01-12", "2026-01-18", "America/Los_Angeles")
    assert (start, end) == (datetime(2026, 1, 12, 8, 0, tzinfo=UTC), datetime(2026, 1, 19, 8, 0, tzinfo=UTC))


def test_instants_pass_through_untouched() -> None:
    start, end = range_bounds("2026-01-12T09:30:00+00:00", "2026-01-18T17:45:00+00:00", "America/Los_Angeles")
    assert (start, end) == (datetime(2026, 1, 12, 9, 30, tzinfo=UTC), datetime(2026, 1, 18, 17, 45, tzinfo=UTC))


def test_zone_names_come_from_the_generic_table() -> None:
    assert long_generic_name("America/Los_Angeles") == "Pacific Time"
    assert long_generic_name("america/los_angeles") == "Pacific Time"
    assert long_generic_name("America/New_York") == "Eastern Time"
