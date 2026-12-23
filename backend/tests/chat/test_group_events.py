from datetime import UTC, datetime

from app.domains.chat.service.group_events import clock, dated, day_label, moved_wording

TZ = "America/Los_Angeles"
NOW = datetime(2026, 12, 1, 20, 0, tzinfo=UTC)


def at(iso: str) -> datetime:
    return datetime.fromisoformat(iso)


def test_moved_same_day_drops_repeated_meridiem() -> None:
    assert moved_wording(at("2026-12-02T23:30:00Z"), at("2026-12-03T00:30:00Z"), TZ, NOW) == {"day": "Wed", "from": "3:30", "to": "4:30 PM"}
    assert moved_wording(at("2026-12-02T23:00:00Z"), at("2026-12-03T01:00:00Z"), TZ, NOW) == {"day": "Wed", "from": "3", "to": "5 PM"}
    assert moved_wording(at("2026-12-02T19:00:00Z"), at("2026-12-02T23:30:00Z"), TZ, NOW) == {"day": "Wed", "from": "11 AM", "to": "3:30 PM"}


def test_moved_other_day_names_date() -> None:
    assert moved_wording(at("2026-12-02T23:30:00Z"), at("2026-12-04T01:00:00Z"), TZ, NOW) == {"day": "Wed", "from": "3:30 PM", "to": "Thu, Dec 3 at 5 PM"}
    assert moved_wording(at("2026-12-18T23:30:00Z"), at("2026-12-19T00:30:00Z"), TZ, NOW) == {"day": "Fri, Dec 18", "from": "3:30", "to": "4:30 PM"}


def test_day_label_inside_week_is_weekday() -> None:
    assert day_label(at("2026-12-02T23:30:00Z"), TZ, "short", NOW) == "Wed"
    assert day_label(at("2026-12-02T23:30:00Z"), TZ, "long", NOW) == "Wednesday"


def test_day_label_outside_week_is_dated() -> None:
    assert day_label(at("2026-12-18T23:30:00Z"), TZ, "short", NOW) == "Fri, Dec 18"


def test_clock_and_dated() -> None:
    assert clock(at("2026-12-02T23:30:00Z"), TZ) == "3:30 PM"
    assert clock(at("2026-12-02T19:00:00Z"), TZ) == "11 AM"
    assert dated(at("2026-12-03T01:00:00Z"), TZ) == "Wed, Dec 2"
