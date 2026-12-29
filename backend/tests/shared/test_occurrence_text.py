from datetime import datetime

import pytest

from app.shared.time import format_occurrence, zoned_to_utc

LA = "America/Los_Angeles"


@pytest.mark.parametrize(
    ("start", "end", "zone", "text"),
    [
        ("2026-12-05 07:00", "2026-12-05 08:00", LA, "Sat, Dec 5 · 7–8 AM"),
        ("2026-12-05 09:00", "2026-12-05 10:30", LA, "Sat, Dec 5 · 9–10:30 AM"),
        ("2026-12-05 12:00", "2026-12-05 13:00", LA, "Sat, Dec 5 · 12–1 PM"),
        ("2026-12-05 00:00", "2026-12-05 01:00", LA, "Sat, Dec 5 · 12–1 AM"),
        ("2026-12-05 11:00", "2026-12-05 12:00", LA, "Sat, Dec 5 · 11 AM–12 PM"),
        ("2026-12-05 11:30", "2026-12-05 12:30", LA, "Sat, Dec 5 · 11:30 AM–12:30 PM"),
        ("2026-12-05 07:00", "2026-12-05 08:00", "America/New_York", "Sat, Dec 5 · 7–8 AM"),
        ("2026-07-04 18:00", "2026-07-04 19:00", "Pacific/Honolulu", "Sat, Jul 4 · 6–7 PM"),
        ("2026-12-05 23:00", "2026-12-06 00:30", LA, "Sat, Dec 5 · 11 PM – Sun, Dec 6 · 12:30 AM"),
        ("2026-12-05 09:00", "2026-12-07 12:00", LA, "Sat, Dec 5 · 9 AM – Mon, Dec 7 · 12 PM"),
        ("2026-12-05 07:00", "2026-12-05 07:00", LA, "Sat, Dec 5 · 7 AM"),
        ("2026-12-05 08:00", "2026-12-05 07:00", LA, "Sat, Dec 5 · 8 AM"),
    ],
)
def test_an_opening_is_one_short_line_in_its_own_time_zone(start: str, end: str, zone: str, text: str) -> None:
    first, last = (zoned_to_utc(*moment.split(" "), zone) for moment in (start, end))
    assert format_occurrence(first, last, zone) == text


@pytest.mark.parametrize(
    ("start", "end", "text"),
    [
        ("2026-12-06T03:00:00Z", "2026-12-06T04:00:00Z", "Sat, Dec 5 · 7–8 PM"),
        ("2027-03-14T09:30:00Z", "2027-03-14T10:30:00Z", "Sun, Mar 14 · 1:30–3:30 AM"),
        ("2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z", "Sun, Nov 1 · 1:30 AM GMT−7 – 1:30 AM GMT−8"),
        ("2026-11-01T10:30:00Z", "2026-11-01T11:30:00Z", "Sun, Nov 1 · 2:30–3:30 AM"),
    ],
)
def test_the_line_stays_true_when_the_clocks_change_and_when_it_is_already_tomorrow_in_utc(start: str, end: str, text: str) -> None:
    assert format_occurrence(start, end, LA) == text
    assert format_occurrence(datetime.fromisoformat(start), datetime.fromisoformat(end), LA) == text


@pytest.mark.parametrize(("start", "end"), [("2026-12-05T15:00:00Z", None), ("not a date", "2026-12-05T16:00:00Z")])
def test_without_a_start_or_an_end_there_is_no_line(start: str, end: str | None) -> None:
    assert format_occurrence(start, end, LA) is None
