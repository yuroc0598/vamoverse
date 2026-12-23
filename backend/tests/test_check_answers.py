import asyncio
import os
import re
import sys

import pytest

from app.check_answers import check, connect, nothing_stays, tell
from app.core import db
from app.domains.bookings.service.checkout import open_checkout
from app.domains.payments.service import processor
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


class Recorder:
    name = "dev"

    def __init__(self) -> None:
        self.asked: list[str] = []

    def __getattr__(self, action: str) -> object:
        self.asked.append(action)
        raise AttributeError(action)


async def _run(*command: str, **more: str) -> tuple[int | None, str]:
    ran = await asyncio.create_subprocess_exec(
        sys.executable, *command, env={**os.environ, **more}, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
    )
    told, _ = await ran.communicate()
    return ran.returncode, told.decode()


async def _expired_checkout() -> None:
    coach, player = await world.coach(), await world.player()
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]])
    group = await world.lesson(coach, priceCents=4000, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booked = await world.booked(player, session["id"], method="card")
    await open_checkout(db.db, player, booked["booking"]["id"], None)
    [held] = await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE status = 'held' RETURNING id")
    [page] = await db.db.query("SELECT status, checkout_session_id AS page FROM payments WHERE booking_id = $1", [held["id"]])
    assert page["page"]


async def test_an_expired_checkout_is_left_to_the_real_server(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await _expired_checkout()
    recorder = Recorder()
    monkeypatch.setattr(processor, "_forced", recorder)
    report = await check(10)
    assert dict(report.faults) == {}
    assert "listBookings" in report.asked
    assert recorder.asked == []


async def test_the_command_has_no_keys_to_other_services_and_reaches_nobody(database: db.Db) -> None:
    await _expired_checkout()
    code, told = await _run("-m", "app.check_answers", STRIPE_SECRET_KEY="sk_live_private", RESEND_API_KEY="re_private", NODE_ENV="production")
    assert code == 0
    assert re.fullmatch(r"2 people, \d+ answers, no faults\. Never asked: [\w, ]+\n", told), told
    [held] = await database.query("SELECT status FROM bookings")
    assert held["status"] == "held"


TALK = """import os, httpx
from app.check_answers import talk_to_nobody
refused = talk_to_nobody()
print(sorted(os.environ))
try:
    httpx.get("http://127.0.0.1:1")
except httpx.ConnectError as error:
    print(len(refused), error)
"""


async def test_the_command_cannot_reach_anybody_even_if_it_tried(database: db.Db) -> None:
    _, told = await _run("-c", TALK, STRIPE_SECRET_KEY="sk_live_private")
    assert told.splitlines() == ["['DATABASE_URL', 'LOG_SINK', 'NODE_ENV']", "1 The data check talks to nobody but the database"]
