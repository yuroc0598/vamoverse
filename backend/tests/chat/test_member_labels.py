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


async def test_parent_without_lessons_gets_account_target(database) -> None:
    from app.domains.chat.service.members import member_taps
    from tests import world

    teacher = await world.coach("Alex Account")
    dave = await world.player("Dave Account")
    taps = await member_taps(database, teacher, [{"userId": dave["userId"], "shownAs": "real"}])
    assert taps[dave["userId"]]["profile"] == {"type": "account", "userId": dave["userId"]}
    assert taps[dave["userId"]]["tap"] == {"kind": "player", "userId": dave["userId"]}
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dave["userId"], teacher["userId"]])
    gated = await member_taps(database, teacher, [{"userId": dave["userId"], "shownAs": "real"}])
    assert gated[dave["userId"]]["profile"] is None
    hidden = await member_taps(database, teacher, [{"userId": dave["userId"], "shownAs": "alias"}])
    assert hidden[dave["userId"]]["profile"] is None
