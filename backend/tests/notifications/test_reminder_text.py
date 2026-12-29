from datetime import datetime

from app.domains.bookings.service.owed import reminded_text, reminded_today_error
from app.domains.notifications.service.reminders import starts_day_word

LA = "America/Los_Angeles"


def _at(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _plain(s: str | None) -> str:
    return (s or "").replace(" ", " ")


def test_reminded_text_coach_timezone() -> None:
    assert _plain(reminded_text(_at("2026-11-28T05:00:00Z"), LA)) == "Reminded · Nov 27"
    assert reminded_text(None, LA) is None


def test_remind_again_time_today_date_otherwise() -> None:
    same = reminded_today_error(_at("2026-11-28T05:00:00Z"), LA, _at("2026-11-28T15:00:00Z"))
    assert _plain(same.message) == "You can remind them again at 9:00 PM."
    assert same.details == {"reason": "reminded_today", **same.details} and same.details["reason"] == "reminded_today"
    assert (
        _plain(reminded_today_error(_at("2026-11-28T15:00:00Z"), LA, _at("2026-11-28T16:00:00Z")).message) == "You can remind them again on Nov 29 at 7:00 AM."
    )
    assert (
        _plain(reminded_today_error(_at("2026-11-28T06:30:00Z"), LA, _at("2026-11-28T07:30:00Z")).message) == "You can remind them again on Nov 28 at 10:30 PM."
    )


def test_starts_day_word_session_timezone() -> None:
    assert starts_day_word(_at("2026-11-29T17:00:00Z"), LA, _at("2026-11-29T07:30:00Z")) == "Tomorrow"
    assert starts_day_word(_at("2026-11-30T03:00:00Z"), LA, _at("2026-11-29T16:00:00Z")) == "Today"
    assert starts_day_word(_at("2026-11-30T03:00:00Z"), "Asia/Tokyo", _at("2026-11-29T16:00:00Z")) == "Today"
    assert starts_day_word(_at("2026-11-29T15:30:00Z"), "Asia/Tokyo", _at("2026-11-29T14:30:00Z")) == "Tomorrow"
    assert _plain(starts_day_word(_at("2026-12-01T17:00:00Z"), LA, _at("2026-11-29T16:00:00Z"))) == "Tue, Dec 1"
