from __future__ import annotations

from app.domains.chat.service import mentions
from tests.shared._codec import run_table


def test_chat_mentions_vectors():
    run_table(
        {
            "mentionRef": mentions.mention_ref,
            "checkMentionSpans": mentions.check_mention_spans,
        },
        "chat_mentions",
    )
