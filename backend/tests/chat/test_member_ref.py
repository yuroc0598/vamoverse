from __future__ import annotations

from app.domains.chat.service import adult_group_ref
from tests.shared._codec import run_table


def test_chat_member_ref_vectors():
    run_table({"memberRef": adult_group_ref.member_ref}, "chat_member_ref")
