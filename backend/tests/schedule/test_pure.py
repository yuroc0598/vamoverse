from __future__ import annotations

from datetime import UTC, datetime

from app.core.text import fill_all
from app.domains.bookings.service.confirm_texts import money_lines
from app.domains.schedule.service.move_preview import change_text
from app.domains.schedule.service.offering_reshape import _tag
from app.domains.schedule.service.recurrence import expand
from app.shared.wording import SERIES_MOVE_COPY

TZ = "America/Los_Angeles"


def _spec(**over: object) -> dict[str, object]:
    base: dict[str, object] = {
        "timezone": TZ,
        "startDate": "2026-03-02",
        "startTime": "18:00",
        "durationMinutes": 60,
        "slotsPerDay": 1,
        "repeatWeekdays": [1],
        "repeatEveryWeeks": 1,
        "endDate": None,
    }
    base.update(over)
    return base  # type: ignore[return-value]


def test_expand_keeps_wall_time_across_spring_forward() -> None:
    got = [(o["startsAt"].isoformat(), o["endsAt"].isoformat()) for o in expand(_spec(), "2026-03-02", "2026-03-16")]  # type: ignore[union-attr]
    assert got == [
        ("2026-03-03T02:00:00+00:00", "2026-03-03T03:00:00+00:00"),
        ("2026-03-10T01:00:00+00:00", "2026-03-10T02:00:00+00:00"),
        ("2026-03-17T01:00:00+00:00", "2026-03-17T02:00:00+00:00"),
    ]


def test_change_text_same_day() -> None:
    assert change_text(datetime(2026, 3, 2, 2, 0, tzinfo=UTC), datetime(2026, 3, 2, 3, 0, tzinfo=UTC), TZ) == "Sun 6 PM → 7 PM"


def test_change_text_other_day() -> None:
    assert change_text(datetime(2026, 3, 2, 2, 0, tzinfo=UTC), datetime(2026, 3, 4, 1, 0, tzinfo=UTC), TZ) == "Sun, Mar 1 6 PM → Tue, Mar 3 5 PM"


def test_method_gone_none_names_coach_twice() -> None:
    body = fill_all(SERIES_MOVE_COPY["methodGoneNone"], how="by card", coach="Maya", methods="cash")
    assert body == "Maya no longer takes cash. Ask Maya how to pay."
    assert "{" not in body


def test_money_lines_skip_invited_only() -> None:
    assert money_lines([]) == []


def test_tag_renders_none_like_javascript() -> None:
    assert _tag(None) == "null"
    assert _tag("2026-12-31") == "2026-12-31"
