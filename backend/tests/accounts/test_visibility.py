from app.core import db
from app.core.db import Db, tx
from app.domains.accounts.service.visibility import readable_lines
from tests import world


async def test_defaults_all_on_but_family(database: Db) -> None:
    owner = await world.player("Vi Ray")
    reader = await world.player("Ria Ray")
    assert await readable_lines(database, reader["userId"], owner["userId"]) == {
        "aboutMe": True,
        "city": True,
        "rating": True,
        "followCounts": True,
    }


async def test_self_sees_everything_including_family(database: Db) -> None:
    owner = await world.player("Pam Ray")
    await world.junior(owner, "Kid Ray", 2016)
    async with tx() as t:
        await t.query(
            "INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'city', false), ($1, 'family', false)",
            [owner["userId"]],
        )
    assert await readable_lines(database, owner["userId"], owner["userId"]) == {
        "aboutMe": True,
        "city": True,
        "rating": True,
        "followCounts": True,
        "family": True,
    }


async def test_hidden_lines_stay_hidden_for_others(database: Db) -> None:
    owner = await world.player("Hal Ray")
    reader = await world.player("Sal Ray")
    async with tx() as t:
        await t.query("INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'rating', false)", [owner["userId"]])
    lines = await readable_lines(database, reader["userId"], owner["userId"])
    assert lines["rating"] is False
    assert lines["city"] is True


async def test_coach_sees_trainee_rating_despite_switch(database: Db) -> None:
    coach = await world.coach("Coach Vis")
    player = await world.player("Trainee Vis")
    lesson = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"])
    async with tx() as t:
        await t.query("INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'rating', false)", [player["userId"]])
    assert (await readable_lines(database, coach["userId"], player["userId"]))["rating"] is True


async def test_coaching_lines_only_for_coaches(database: Db) -> None:
    coach = await world.coach("Coach Lines")
    player = await world.player("Player Lines")
    assert set(await readable_lines(database, player["userId"], coach["userId"])) == {
        "aboutMe",
        "city",
        "rating",
        "followCounts",
        "prices",
        "homeCourts",
        "credentials",
        "openClasses",
    }
    assert "prices" not in await readable_lines(database, coach["userId"], player["userId"])
