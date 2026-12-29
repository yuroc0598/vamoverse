import asyncio
import os
import sys

import pytest

from app import timeline, worker
from app.core import db
from tests import world


async def _run(*command: str) -> tuple[int | None, str]:
    ran = await asyncio.create_subprocess_exec(sys.executable, *command, env={**os.environ}, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    told, _ = await ran.communicate()
    return ran.returncode, told.decode()


async def test_lifespan_opens_and_settles(database: db.Db) -> None:
    code, told = await _run("-c", LIFESPAN)
    assert (code, "lifespan open" in told) == (0, True)


async def test_migrate_applies_nothing_twice(database: db.Db) -> None:
    code, told = await _run("-m", "app.migrate")
    assert (code, "db.migrated" in told) == (0, True)


async def test_worker_runs_named_jobs_and_reports(database: db.Db) -> None:
    code, told = await _run("-c", WORKER_RUN.replace("NAME", "frequent"))
    assert (code, told.rstrip().rsplit("\n", 1)[-1]) == (0, "0")
    code, told = await _run("-c", WORKER_RUN.replace("NAME", "nope"))
    assert (code, told.rstrip().rsplit("\n", 1)[-1]) == (1, "1")


class _Stop(Exception):
    pass


async def test_serve_waits_for_the_minute_then_runs_what_is_due(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps: list[float] = []
    ticks: list = []
    ran: list[str] = []

    async def nap(seconds: float) -> None:
        sleeps.append(seconds)
        if len(sleeps) == 2:
            raise _Stop()

    def owed(at) -> list[str]:  # type: ignore[no-untyped-def]
        ticks.append(at)
        return ["frequent"]

    async def fake_run(name: str) -> bool:
        ran.append(name)
        return True

    monkeypatch.setattr(worker.asyncio, "sleep", nap)
    monkeypatch.setattr(worker, "due", owed)
    monkeypatch.setattr(worker, "run_once", fake_run)
    with pytest.raises(_Stop):
        await worker.serve()
    assert [tick.second for tick in ticks] == [0]
    assert [tick.microsecond for tick in ticks] == [0]
    assert (ran, len(sleeps)) == (["frequent"], 2)


def test_timeline_asks_for_who_since_and_where(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "argv", ["timeline", "--user", "usr_" + "1" * 32, "--since", "2h", "--limit", "7", "--tz", "America/Los_Angeles"])
    asked = timeline._asked()
    assert (asked.user, asked.since, asked.limit, asked.tz) == ("usr_" + "1" * 32, 2 * 60 * 60 * 1000, 7, "America/Los_Angeles")
    monkeypatch.setattr(sys, "argv", ["timeline"])
    with pytest.raises(SystemExit):
        timeline._asked()


async def test_timeline_names_strangers_and_shows_people(database: db.Db) -> None:
    code, told = await _run("-m", "app.timeline", "--user", "nobody-here")
    assert code == 1 and "No account matches nobody-here." in told
    player = await world.player()
    code, _ = await _run("-m", "app.timeline", "--user", player["userId"])
    assert code == 0


REFUSE_TALK = """import socket
from app.check_answers import talk_to_nobody
refused = talk_to_nobody()
try:
    socket.socket().connect(("127.0.0.1", 1))
    print("reached")
except PermissionError as error:
    print("stopped", refused, error)
print("lookup", socket.getaddrinfo("localhost", 80) != [])
"""
LIFESPAN = (
    "import asyncio\n"
    "from app.main import app, lifespan\n"
    "async def main() -> None:\n"
    "    async with lifespan(app):\n"
    "        print('lifespan open')\n"
    "asyncio.run(main())"
)
WORKER_RUN = "import asyncio, sys\nfrom app.worker import main\ncode = asyncio.run(main(['NAME']))\nprint(code)\nsys.exit(code)"


async def test_check_answers_refuse_stops_only_connections(database: db.Db) -> None:
    code, told = await _run("-c", REFUSE_TALK)
    assert code == 0
    assert "stopped ['socket.connect'] The data check talks to nobody but the database" in told
    assert "lookup True" in told
