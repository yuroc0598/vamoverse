from datetime import UTC, datetime

import pytest

from app.core.activity.timeline import format_timeline, parse_since

UTC = UTC

ROWS = [
    {
        "ts": datetime(2026, 12, 1, 9, 0, 1, 500000, tzinfo=UTC),
        "source": "ios",
        "kind": "command",
        "name": "bookings.create",
        "userId": "usr_1",
        "sessionId": None,
        "requestId": "req-12345678",
        "screen": None,
        "durationMs": 42,
        "ok": True,
        "code": None,
        "props": {},
    },
    {
        "ts": datetime(2026, 12, 1, 9, 0, 2, tzinfo=UTC),
        "source": "server",
        "kind": "event",
        "name": "booking.created",
        "userId": "usr_1",
        "sessionId": None,
        "requestId": None,
        "screen": "/sessions",
        "durationMs": None,
        "ok": True,
        "code": None,
        "props": {"method": "card", "count": 2, "active": False},
    },
    {
        "ts": datetime(2026, 12, 1, 9, 0, 3, tzinfo=UTC),
        "source": "web",
        "kind": "command",
        "name": "unknown.cmd",
        "userId": None,
        "sessionId": None,
        "requestId": None,
        "screen": None,
        "durationMs": 1500,
        "ok": False,
        "code": "conflict",
        "props": {"reason": "busy", "field": "time"},
    },
]

EXPECTED = (
    "01:00:01.500  srv     command   bookings.create         ok  42 ms  from ios  req req-1234\n"
    "01:00:02.000  srv     event     booking.created  on /sessions  no active  count=2  method=card\n"
    "01:00:03.000  srv     command   unknown.cmd             failed conflict (busy) field=time  1.5 s  from web"
)


def test_format_timeline_matches_typescript() -> None:
    assert format_timeline(ROWS, time_zone="America/Los_Angeles") == EXPECTED


def test_format_timeline_empty() -> None:
    assert format_timeline([]) == "Nothing logged for that person in that time."


def test_parse_since() -> None:
    assert parse_since("30m") == 1_800_000
    assert parse_since("2h") == 7_200_000
    assert parse_since("3d") == 259_200_000
    assert parse_since("24h") == 86_400_000
    with pytest.raises(ValueError, match=r"Use --since like 30m, 2h or 3d\."):
        parse_since("bogus")
