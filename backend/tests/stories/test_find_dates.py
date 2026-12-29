from app.domains.find.dates import day_ordinal


def test_day_ordinal_rejects_non_dates() -> None:
    assert day_ordinal(20260301) is None
    assert day_ordinal("tomorrow") is None
    assert day_ordinal("2026-13-01") is None
    assert day_ordinal("2026-02-30") is not None
    assert day_ordinal("2026-03-02") == day_ordinal("2026-03-02")
    early = day_ordinal("2026-03-02")
    late = day_ordinal("2026-03-03")
    assert early is not None and late is not None and late > early
