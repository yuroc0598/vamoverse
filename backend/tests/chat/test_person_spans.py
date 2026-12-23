from __future__ import annotations

from app.domains.chat.service import person_spans
from tests.shared._codec import run_table


def test_chat_person_spans_vectors():
    run_table({"personSpans": person_spans.person_spans}, "chat_person_spans")
