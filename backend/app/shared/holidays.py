from __future__ import annotations

from datetime import date


def _iso(year: int, month: int, day: int) -> str:
    return f"{year}-{month:02d}-{day:02d}"


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> str:
    first = date(year, month, 1).weekday()
    first_sunday = (first + 1) % 7
    return _iso(year, month, 1 + ((weekday - first_sunday + 7) % 7) + (n - 1) * 7)


def _last_weekday(year: int, month: int, weekday: int) -> str:
    last_day = (date(year + (1 if month == 12 else 0), 1 if month == 12 else month + 1, 1) - date(year, month, 1)).days
    last = date(year, month, last_day).weekday()
    last_sunday = (last + 1) % 7
    return _iso(year, month, last_day - ((last_sunday - weekday + 7) % 7))


def _us_holidays(year: int) -> dict[str, str]:
    return {
        _iso(year, 1, 1): "New Year\u2019s Day",
        _nth_weekday(year, 1, 1, 3): "Martin Luther King Jr. Day",
        _nth_weekday(year, 2, 1, 3): "Presidents\u2019 Day",
        _last_weekday(year, 5, 1): "Memorial Day",
        _iso(year, 6, 19): "Juneteenth",
        _iso(year, 7, 4): "Independence Day",
        _nth_weekday(year, 9, 1, 1): "Labor Day",
        _nth_weekday(year, 10, 1, 2): "Columbus Day",
        _iso(year, 11, 11): "Veterans Day",
        _nth_weekday(year, 11, 4, 4): "Thanksgiving",
        _iso(year, 12, 25): "Christmas",
    }


def holiday_on(date_text: str) -> str | None:
    try:
        year = int(date_text[:4])
    except ValueError:
        return None
    return _us_holidays(year).get(date_text)
