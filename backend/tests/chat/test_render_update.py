from __future__ import annotations

from app.domains.chat.service import updates
from tests.shared._codec import run_table


def test_chat_render_update_vectors():
    run_table({"renderUpdate": updates.render_update}, "chat_render_update")
