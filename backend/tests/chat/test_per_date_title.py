from __future__ import annotations

from app.domains.chat.service import threads
from tests.shared._codec import run_table


def test_chat_per_date_title_vectors():
    run_table({"perDateTitle": threads.per_date_title}, "chat_per_date_title")
