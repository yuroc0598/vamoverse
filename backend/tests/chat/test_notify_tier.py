from __future__ import annotations

from app.domains.chat.service import notify_tier
from tests.shared._codec import run_table


def test_chat_notify_tier_vectors():
    run_table({"plainSendPushes": notify_tier.plain_send_pushes}, "chat_notify_tier")
