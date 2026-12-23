from __future__ import annotations

from app.domains.chat.service import members, threads
from tests.shared._codec import run_table


def test_chat_member_labels_vectors():
    run_table(
        {
            "memberLabel": members.member_label,
            "memberPhoto": members.member_photo,
            "shownAsOf": members.shown_as_of,
            "oneToOne": threads.one_to_one,
        },
        "chat_member_labels",
    )
