from datetime import datetime
from typing import Any

import pytest

from app.domains.schedule.service.start_times import default_start, start_on
from app.shared import time as time_

LA = "America/Los_Angeles"


def span(day: str, start: str, end: str) -> dict[str, Any]:
    return {"startsAt": time_.zoned_to_utc(day, start, LA), "endsAt": time_.zoned_to_utc(day, end, LA)}


def dt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


@pytest.mark.parametrize(
    ("now", "want"),
    [
        ("2026-11-29T00:59:00Z", {"date": "2026-11-28", "time": "18:00"}),
        ("2026-11-29T01:01:00Z", {"date": "2026-11-28", "time": "19:00"}),
        ("2026-11-29T05:34:00Z", {"date": "2026-11-29", "time": "18:00"}),
    ],
)
def test_default_start_tonight_or_next_hour(now: str, want: dict[str, str]) -> None:
    assert default_start(LA, dt(now)) == want


def test_default_start_tokyo_and_usual_override() -> None:
    assert default_start(LA, dt("2026-11-29T05:34:00Z"), [], "15:30") == {"date": "2026-11-29", "time": "15:30"}
    assert default_start("Asia/Tokyo", dt("2026-11-29T05:34:00Z")) == {"date": "2026-11-29", "time": "18:00"}


@pytest.mark.parametrize(
    ("day", "now", "busy", "usual", "want"),
    [
        ("2026-11-29", "2026-11-30T03:40:00Z", [], None, {"date": "2026-11-29", "time": "21:00"}),
        ("2026-11-29", "2026-11-30T04:00:00Z", [], None, {"date": "2026-11-29", "time": "21:00"}),
        ("2026-11-29", "2026-11-30T04:01:00Z", [], None, None),
        ("2026-11-29", "2026-11-30T07:10:00Z", [], None, None),
        ("2026-11-29", "2026-11-30T06:00:00Z", [], None, None),
        ("2026-12-02", "2026-11-30T03:40:00Z", [], "15:30", {"date": "2026-12-02", "time": "15:30"}),
        ("2026-11-29", "2026-11-30T00:59:00Z", [], None, {"date": "2026-11-29", "time": "18:00"}),
        ("2026-11-29", "2026-11-30T01:01:00Z", [], None, {"date": "2026-11-29", "time": "19:00"}),
        ("2026-11-30", "2026-11-30T07:10:00Z", [], None, {"date": "2026-11-30", "time": "18:00"}),
        ("2026-11-28", "2026-11-30T03:40:00Z", [], None, None),
    ],
)
def test_start_on_empty_day_bounds(day: str, now: str, busy: list, usual: str | None, want: dict[str, str] | None) -> None:
    assert start_on(day, LA, dt(now), busy, usual) == want


def test_start_on_skips_busy_hours() -> None:
    now = dt("2026-11-30T03:40:00Z")
    day = "2026-12-01"
    assert start_on(day, LA, now, [span(day, "16:00", "17:00"), span(day, "18:00", "20:00")]) == {"date": day, "time": "17:00"}
    assert start_on("2026-12-03", LA, now, [span("2026-12-03", "16:00", "19:00")]) == {"date": "2026-12-03", "time": "19:00"}
    assert start_on("2026-12-03", LA, now, [span("2026-12-03", "15:30", "16:45")]) == {"date": "2026-12-03", "time": "17:00"}
    assert start_on("2026-12-03", LA, now, [span("2026-12-03", "16:00", "22:00")]) == {"date": "2026-12-03", "time": "07:00"}
    assert start_on("2026-12-03", LA, now, [span("2026-12-03", "16:00", "22:00")], "14:00") == {"date": "2026-12-03", "time": "14:00"}
    assert start_on("2026-12-04", LA, now, [span("2026-12-03", "16:00", "22:00")], "17:00") == {"date": "2026-12-04", "time": "17:00"}


def test_start_on_suggests_around_busy_evening() -> None:
    now = dt("2026-11-29T20:00:00Z")
    day = "2026-11-30"
    assert start_on(day, LA, now, [span(day, "18:00", "19:00")]) == {"date": day, "time": "19:00"}
    assert start_on(day, LA, now, [span(day, "18:00", "19:00"), span(day, "19:00", "20:00")]) == {"date": day, "time": "20:00"}
    assert start_on(day, LA, now, [span(day, "18:00", "23:00")]) == {"date": day, "time": "07:00"}
    half = {"startsAt": span(day, "18:30", "19:30")["startsAt"], "endsAt": span(day, "18:30", "19:30")["endsAt"]}
    assert start_on(day, LA, now, [half]) == {"date": day, "time": "20:00"}
    assert default_start(LA, dt("2026-11-30T08:00:00Z"), [span(day, "18:00", "19:00")]) == {"date": day, "time": "19:00"}
