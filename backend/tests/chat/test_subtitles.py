from __future__ import annotations

from app.domains.chat.service import subtitles
from tests.shared._codec import run_table


def test_chat_subtitles_vectors():
    run_table({"weeklyText": subtitles.weekly_text}, "chat_subtitles")
