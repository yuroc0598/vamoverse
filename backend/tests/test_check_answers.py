import pytest

from app.check_answers import check, connect, nothing_stays, tell
from app.core import db
from tests import world

HASHES = "SELECT md5(coalesce(string_agg(t::text, ',' ORDER BY t::text), '')) AS hash FROM \"{}\" t"


async def _busy_world() -> None:
    coach, player, parent = await world.coach(), await world.player(), await world.player("Dana Parent")
    group = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    await world.booked(player, session["id"])
    await world.junior(parent, "Kim", 2016)
    await world.registered(player, await world.camp(coach))


async def _everything() -> dict[str, str]:
    tables = await db.db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'")
    return {table["name"]: (await db.db.query(HASHES.format(table["name"])))[0]["hash"] for table in tables}


async def test_reads_what_everybody_sees_and_changes_nothing(database: db.Db, capsys: pytest.CaptureFixture[str]) -> None:
    await _busy_world()
    before = await _everything()
    report = await check(10)
    assert dict(report.faults) == {}
    assert report.people == 3
    assert {"listBookings", "getBooking", "getEvent", "listThreads", "listMessages", "getRegistration", "getCoach", "getClient"} <= report.asked
    assert await _everything() == before
    assert tell(report) == 0
    assert "no faults" in capsys.readouterr().out


async def test_names_the_place_that_does_not_fit_but_not_the_value(database: db.Db, capsys: pytest.CaptureFixture[str]) -> None:
    await _busy_world()
    [was] = await database.query("SELECT pg_get_constraintdef(oid) AS check FROM pg_constraint WHERE conname = 'offerings_discipline_check'")
    await database.query("ALTER TABLE offerings DROP CONSTRAINT offerings_discipline_check")
    try:
        await database.query("UPDATE offerings SET discipline = 'private words'")
        assert tell(await check(10)) == 1
    finally:
        await database.query("UPDATE offerings SET discipline = NULL")
        await database.query(f"ALTER TABLE offerings ADD CONSTRAINT offerings_discipline_check {was['check']}")
    told = capsys.readouterr().out
    assert "getOffering: discipline literal_error (1 people)" in told
    assert "private words" not in told


async def test_whatever_a_read_writes_is_undone(database: db.Db) -> None:
    person = await world.player()
    async with await connect() as conn, nothing_stays(conn):
        async with db.tx() as t:
            await t.query("UPDATE users SET display_name = 'Somebody else'")
        await db.db.query("DELETE FROM notifications")
    [kept] = await database.query("SELECT display_name AS name FROM users WHERE id = $1", [person["userId"]])
    assert kept["name"] == "Maya Chen"
