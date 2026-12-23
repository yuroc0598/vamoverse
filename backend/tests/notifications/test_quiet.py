from datetime import UTC, datetime

from app.core.clock import from_ms
from app.domains.notifications.service.preferences import first_local_instant, quiet_until

PREFS = {"quietHours": True, "quietFrom": "22:00", "quietTo": "07:00"}


def test_first_local_instant_matches_typescript() -> None:
    assert from_ms(first_local_instant("2026-03-08", "02:30", "America/New_York")) == datetime(2026, 3, 8, 7, 0, tzinfo=UTC)
    assert from_ms(first_local_instant("2026-11-01", "01:30", "America/New_York")) == datetime(2026, 11, 1, 5, 30, tzinfo=UTC)
    assert from_ms(first_local_instant("2026-12-22", "22:00", "America/New_York")) == datetime(2026, 12, 23, 3, 0, tzinfo=UTC)


def test_quiet_until_matches_typescript() -> None:
    assert quiet_until(datetime(2026, 12, 23, 5, 0, tzinfo=UTC), "America/New_York", PREFS) == datetime(2026, 12, 23, 12, 0, tzinfo=UTC)
    assert quiet_until(datetime(2026, 12, 23, 15, 0, tzinfo=UTC), "America/New_York", PREFS) is None
    assert quiet_until(datetime(2026, 12, 23, 5, 0, tzinfo=UTC), "America/New_York", {**PREFS, "quietHours": False}) is None
    assert quiet_until(datetime(2026, 12, 23, 5, 0, tzinfo=UTC), "America/New_York", {**PREFS, "quietFrom": "07:00", "quietTo": "07:00"}) is None
