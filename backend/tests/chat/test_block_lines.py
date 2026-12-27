from app.core import db
from app.domains.chat.service.reading import thread_view_of
from app.domains.chat.service.threads import direct_thread, require_member
from tests import world


async def _blocked_chat(database: db.Db) -> tuple:
    teacher = await world.coach("Alex Block")
    family = await world.player("Dave Block")
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], family["userId"]])
    return teacher, family, thread_id


async def test_blocker_and_blocked_lines(database: db.Db) -> None:
    teacher, family, thread_id = await _blocked_chat(database)
    coach_view = await thread_view_of(database, teacher, await require_member(database, teacher, thread_id))
    assert coach_view["cantSend"] == "You blocked Dave. Booked lessons stay on the calendar."
    family_view = await thread_view_of(database, family, await require_member(database, family, thread_id))
    assert family_view["cantSend"] == "You can’t write to Alex. Booked lessons stay on the calendar."
    assert family_view["username"] is not None


async def test_reporter_line(database: db.Db) -> None:
    teacher, family, thread_id = await _blocked_chat(database)
    await database.query(
        "INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, target_type) VALUES ($1, $2, $3, $4, 'user')",
        ["rpt_1", thread_id, teacher["userId"], family["userId"]],
    )
    coach_view = await thread_view_of(database, teacher, await require_member(database, teacher, thread_id))
    assert coach_view["cantSend"] == "You reported Dave Block. You can’t message, book or invite each other."


async def test_hitter_says_sessions(database: db.Db) -> None:
    teacher = await world.coach("Sam Hit")
    await database.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    family = await world.player("Dave Hit")
    assert teacher["providerId"] is not None
    thread_id = await direct_thread(database, teacher["providerId"], family["userId"])
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], family["userId"]])
    coach_view = await thread_view_of(database, teacher, await require_member(database, teacher, thread_id))
    assert coach_view["cantSend"] == "You blocked Dave. Booked sessions stay on the calendar."
