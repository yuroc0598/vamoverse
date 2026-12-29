from typing import Any

from app.core import clock
from app.domains.schedule.service.recurrence import expand


def base(**over: Any) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "timezone": "America/Los_Angeles",
        "startDate": "2026-12-01",
        "startTime": "18:00",
        "durationMinutes": 90,
        "slotsPerDay": 1,
        "repeatWeekdays": None,
        "repeatEveryWeeks": 1,
        "endDate": None,
    }
    spec.update(over)
    return spec  # type: ignore[return-value]


def iso(rows: list[dict[str, Any]]) -> list[str]:
    return [clock.iso(r["startsAt"]) for r in rows]


def test_single_session_when_not_repeating() -> None:
    assert iso(expand(base(), "2026-11-23", "2027-02-01")) == ["2026-12-02T02:00:00.000Z"]
    assert expand(base(), "2026-12-02", "2027-02-01") == []


def test_repeats_weekdays_keeping_local_time_across_dst() -> None:
    spec = base(startDate="2027-03-01", repeatWeekdays=[2, 4])
    assert iso(expand(spec, "2027-03-01", "2027-03-18")) == [
        "2027-03-03T02:00:00.000Z",
        "2027-03-05T02:00:00.000Z",
        "2027-03-10T02:00:00.000Z",
        "2027-03-12T02:00:00.000Z",
        "2027-03-17T01:00:00.000Z",
        "2027-03-19T01:00:00.000Z",
    ]


def test_every_other_week_end_date_and_window() -> None:
    spec = base(startDate="2026-12-01", repeatWeekdays=[2], repeatEveryWeeks=2, endDate="2026-12-31")
    assert [r["startsAt"].isoformat()[:10] for r in expand(spec, "2026-11-01", "2027-06-01")] == ["2026-12-02", "2026-12-16", "2026-12-30"]


def test_splits_window_into_back_to_back_slots() -> None:
    spec = base(durationMinutes=60, slotsPerDay=3, startTime="16:00")
    assert [(clock.iso(s["startsAt"]), clock.iso(s["endsAt"])) for s in expand(spec, "2026-12-01", "2026-12-01")] == [
        ("2026-12-02T00:00:00.000Z", "2026-12-02T01:00:00.000Z"),
        ("2026-12-02T01:00:00.000Z", "2026-12-02T02:00:00.000Z"),
        ("2026-12-02T02:00:00.000Z", "2026-12-02T03:00:00.000Z"),
    ]


def test_slots_never_spill_past_midnight() -> None:
    assert len(expand(base(startTime="22:00", durationMinutes=60, slotsPerDay=4), "2026-12-01", "2026-12-01")) == 2
