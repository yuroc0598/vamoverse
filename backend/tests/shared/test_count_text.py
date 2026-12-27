from __future__ import annotations

from app.core.text import count_text
from app.shared.wording import MONEY_LINE_LABELS


def test_count_text_picks_singular_for_one():
    assert count_text("{n} lesson taught|{n} lessons taught", 1) == "1 lesson taught"
    assert count_text("{n} lesson taught|{n} lessons taught", 18) == "18 lessons taught"
    assert count_text("{n} lessons taught", 1) == "1 lessons taught"


def test_month_sessions_line_counts_right():
    assert count_text(MONEY_LINE_LABELS["sessionsTaught"], 1) == "1 lesson taught"
    assert count_text(MONEY_LINE_LABELS["sessionsTaught"], 7) == "7 lessons taught"
