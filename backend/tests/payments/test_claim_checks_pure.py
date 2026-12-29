from datetime import UTC, datetime

from app.domains.payments.service.claim_checks import _what_text


def _row(**over: object) -> dict:
    base: dict = {
        "playerName": "Maya Chen",
        "payerName": "Maya Chen",
        "startsAt": None,
        "timezone": "America/Los_Angeles",
        "title": "Summer Camp",
    }
    base.update(over)
    return base


def test_what_text_own_lesson() -> None:
    assert "the lesson on" in _what_text(_row(startsAt=datetime(2026, 7, 1, 9, tzinfo=UTC)))


def test_what_text_other_lesson() -> None:
    assert "Maya\u2019s lesson on" in _what_text(_row(startsAt=datetime(2026, 7, 1, 9, tzinfo=UTC), payerName="Dave Kim"))


def test_what_text_event() -> None:
    assert "Summer Camp" in _what_text(_row())
