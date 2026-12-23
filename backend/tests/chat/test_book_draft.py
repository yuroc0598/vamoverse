from app.domains.chat.service.book_draft import parse_day_time

TODAY = "2026-12-01"


def test_saturday_at_nine() -> None:
    assert parse_day_time("See you Saturday at 9", TODAY) == {"date": "2026-12-05", "startTime": "09:00"}


def test_tomorrow_without_time() -> None:
    assert parse_day_time("How about tomorrow morning?", TODAY) == {"date": "2026-12-02", "startTime": None}


def test_month_date_with_pm() -> None:
    assert parse_day_time("Dec 25 at 5pm", TODAY) == {"date": "2026-12-25", "startTime": "17:00"}


def test_no_date_gives_null() -> None:
    assert parse_day_time("no date here", TODAY) is None


def test_first_weekday_and_time_win() -> None:
    assert parse_day_time("Tue 7:30 and Thu 8", TODAY) == {"date": "2026-12-08", "startTime": "07:30"}


def test_slash_date() -> None:
    assert parse_day_time("12/25 10am", TODAY) == {"date": "2026-12-25", "startTime": "10:00"}
