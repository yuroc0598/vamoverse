from app.core import db
from app.domains.chat.service.payment_remind import reminder_blocked_text
from tests import world


async def test_no_block_no_text(database: db.Db) -> None:
    teacher = await world.coach("Coach Remind")
    family = await world.player("Dave Remind")
    assert teacher["providerId"] is not None
    assert await reminder_blocked_text(database, teacher["providerId"], teacher["userId"], family["userId"]) is None


async def test_coach_block_names_the_payer(database: db.Db) -> None:
    teacher = await world.coach("Coach Remind")
    family = await world.player("Dave Remind")
    assert teacher["providerId"] is not None
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], family["userId"]])
    assert (
        await reminder_blocked_text(database, teacher["providerId"], teacher["userId"], family["userId"]) == "You can't send Dave a reminder. Nothing was sent."
    )


async def test_user_block_either_direction(database: db.Db) -> None:
    teacher = await world.coach("Coach Remind")
    family = await world.player("Dave Remind")
    assert teacher["providerId"] is not None
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [family["userId"], teacher["userId"]])
    assert (
        await reminder_blocked_text(database, teacher["providerId"], teacher["userId"], family["userId"]) == "You can't send Dave a reminder. Nothing was sent."
    )
