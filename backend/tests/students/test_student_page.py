from datetime import UTC, datetime, timedelta

from app.domains.students.service.student_rows import lesson_rows


def _lesson(n: int) -> dict:
    start = datetime(2026, 12, 30, 17, 0, tzinfo=UTC)
    return {
        "sessionId": f"ses_{n}",
        "bookingId": f"bkn_{n}",
        "kind": "private",
        "title": "Private",
        "weekdays": [2],
        "offeringId": None,
        "startsAt": start,
        "endsAt": start + timedelta(hours=1),
        "timezone": "America/Los_Angeles",
        "status": "invited",
    }


def test_invited_singles_without_offering_group_once() -> None:
    rows, _ = lesson_rows([_lesson(1), _lesson(2)], "Sam")
    assert len(rows) == 1
