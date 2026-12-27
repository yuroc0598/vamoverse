from app.core import db
from app.core.ids import new_id
from app.domains.bookings.repo import lesson_requests as repo
from app.domains.bookings.service import lesson_requests as lesson_svc
from tests import world


async def _asked(database: db.Db) -> tuple[str, dict, dict, dict]:
    teacher = await world.coach("Alex Photo")
    parent = await world.player("Dave Photo")
    kid = await world.junior(parent, "Noah Photo", 2016)
    await db.db.query("UPDATE users SET avatar_url = 'https://img.test/dave.png' WHERE id = $1", [parent["userId"]])
    await db.db.query("INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'booking')", [teacher["providerId"], kid["id"]])
    request_id = new_id("lrq")
    await db.db.query(repo.INSERT, [request_id, teacher["providerId"], kid["id"], parent["userId"], "private"])
    return request_id, teacher, parent, kid


async def test_asked_by_photo_only_for_teaching_coach(database: db.Db) -> None:
    request_id, teacher, parent, kid = await _asked(database)
    card = await lesson_svc.read_lesson_card(db.db, request_id, "coach")
    assert card["askedBy"]["photoUrl"] == "https://img.test/dave.png"
    family = await lesson_svc.read_lesson_card(db.db, request_id, "family")
    assert family["askedBy"]["photoUrl"] is None
    await db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], kid["id"]])
    gone = await lesson_svc.read_lesson_card(db.db, request_id, "coach")
    assert gone["askedBy"]["photoUrl"] is None
    await db.db.query("UPDATE clients SET status = 'active' WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], kid["id"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    blocked = await lesson_svc.read_lesson_card(db.db, request_id, "coach")
    assert blocked["askedBy"]["photoUrl"] is None
