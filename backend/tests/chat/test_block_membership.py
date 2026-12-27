import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.chat.service.members import list_members
from app.domains.chat.service.reading import thread_view_of
from app.domains.chat.service.sending import send_message
from app.domains.chat.service.threads import offering_thread, require_member, sync_members
from tests import world


async def _class_chat(database: db.Db):
    teacher = await world.coach("Coach Stay")
    made = await world.lesson(teacher)
    player = await world.player("Pia Stay")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    await world.booked(player, session["id"])
    thread_id = await offering_thread(database, teacher["providerId"], made["offering"]["id"])
    await sync_members(database, thread_id, "offering")
    return teacher, player, thread_id


async def _member_left(database: db.Db, thread_id: str, user_id: str):
    [row] = await database.query("SELECT left_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, user_id])
    return row["left_at"]


async def test_coach_block_keeps_family_in_class_chat(database: db.Db) -> None:
    teacher, player, thread_id = await _class_chat(database)
    assert await _member_left(database, thread_id, player["userId"]) is None
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], player["userId"]])
    await sync_members(database, thread_id, "offering")
    assert await _member_left(database, thread_id, player["userId"]) is None
    view = await thread_view_of(database, player, await require_member(database, player, thread_id))
    assert view["id"] == thread_id
    names = [entry["label"] for entry in (await list_members(database, teacher, thread_id))["members"]]
    assert "Pia Stay" in names
    with pytest.raises(AppError) as refused:
        await send_message(database, player, thread_id, "hi")
    assert refused.value.reason == "blocked_pair"


async def test_family_block_keeps_class_chat(database: db.Db) -> None:
    teacher, player, thread_id = await _class_chat(database)
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [player["userId"], teacher["userId"]])
    await sync_members(database, thread_id, "offering")
    assert await _member_left(database, thread_id, player["userId"]) is None
    view = await thread_view_of(database, player, await require_member(database, player, thread_id))
    assert view["id"] == thread_id
