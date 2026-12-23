import argparse
import asyncio
import os
import re
import sys
from collections import defaultdict
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, redirect_stderr, redirect_stdout
from dataclasses import dataclass, field
from datetime import timedelta
from io import StringIO
from itertools import islice, product
from typing import Any

import httpx
from psycopg import AsyncConnection
from starlette.types import Receive, Scope, Send

from app.api.caller import Caller
from app.api.deps import release_holds
from app.api.inside import Operation, operations
from app.core import clock, db
from app.core.db import CONNECTION, Transaction, configure, conninfo
from app.domains.accounts.service.accounts import load_actor
from app.main import app

PEOPLE = """SELECT id FROM users WHERE deleted_at IS NULL
      ORDER BY (SELECT max(created_at) FROM auth_sessions WHERE user_id = users.id) DESC NULLS LAST, created_at DESC LIMIT $1"""
ID = re.compile(r"([a-z]+)_[0-9a-f]{32}")
KINDS = {
    "bkg": "bookingId", "cnv": "threadId", "eop": "optionId", "evd": "dayId", "evt": "eventId", "msg": "messageId", "off": "offeringId", "pkg": "packageId",
    "ply": "playerId", "reg": "registrationId", "ses": "sessionId", "usr": "userId",
}  # fmt: skip
MOST = 12
AT_ONCE = 5
NUMBER = re.compile(r"\d+")
KEPT = {"DATABASE_URL", "PGSSL", "PGSSL_CA"}

type Seen = defaultdict[str, dict[str, None]]


@dataclass
class Report:
    people: int = 0
    answers: int = 0
    asked: set[str] = field(default_factory=set)
    faults: defaultdict[tuple[str, str], set[str]] = field(default_factory=lambda: defaultdict(set))


class InsideOurs(Transaction):
    async def query(self, sql: str, params: Any = ()) -> list[Any]:
        return [] if sql.startswith("SET TRANSACTION") else await super().query(sql, params)


class Undone:
    def __init__(self, conn: AsyncConnection[Any]) -> None:
        self._conn = conn

    async def query(self, sql: str, params: Any = ()) -> list[Any]:
        return await InsideOurs(self._conn).query(sql, params)

    @asynccontextmanager
    async def tx(self) -> AsyncIterator[Transaction]:
        async with self._conn.transaction():
            yield InsideOurs(self._conn)


async def connect() -> AsyncConnection[Any]:
    conn = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), **CONNECTION)
    await configure(conn)
    return conn


@asynccontextmanager
async def nothing_stays(conn: AsyncConnection[Any]) -> AsyncIterator[None]:
    async with conn.transaction(force_rollback=True):
        await conn.execute("SET LOCAL lock_timeout = '2s'")
        db.scope(Undone(conn))
        try:
            yield
        finally:
            db.scope(None)


def _remember(answer: Any, seen: Seen, key: str = "") -> None:
    if isinstance(answer, dict):
        for name, value in answer.items():
            _remember(value, seen, name)
    elif isinstance(answer, list):
        for value in answer:
            _remember(value, seen, key)
    elif isinstance(answer, str):
        found = ID.fullmatch(answer)
        if found and found[1] in KINDS:
            seen[KINDS[found[1]]][answer] = None
        elif key.lower().endswith("slug"):
            seen["slug"][answer] = None


def _choices(name: str, shape: dict[str, Any], seen: Seen) -> list[str]:
    today = clock.now().date()
    days = {"from": today - timedelta(days=7), "to": today + timedelta(days=30), "date": today}
    if name in days:
        return [days[name].isoformat()]
    if name == "month":
        return [today.isoformat()[:7]]
    return [str(value) for value in shape["enum"]] if "enum" in shape else list(seen[name])


def _questions(operation: Operation, seen: Seen) -> Iterator[dict[str, str]]:
    choices = [_choices(name, operation.fields[name], seen) for name in operation.required]
    return (dict(zip(operation.required, picked, strict=True)) for picked in islice(product(*choices), MOST))


async def _ask(who: Caller, operation: Operation, given: dict[str, str]) -> Any:
    async def as_this_person(scope: Scope, receive: Receive, send: Send) -> None:
        await app({**scope, "state": {"inside": who}}, receive, send)

    query = {name: value for name, value in given.items() if operation.places[name] == "query"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=as_this_person), base_url="http://inside") as client:
        answer = await client.get(operation.path.format_map(given), params=query)
    if answer.is_server_error:
        raise RuntimeError(f"{operation.name} answered {answer.status_code}")
    return answer.json() if answer.headers.get("content-type", "").startswith("application/json") else None


async def _check_person(conn: AsyncConnection[Any], who: Caller, person: str, report: Report) -> None:
    seen: Seen = defaultdict(dict)
    reads = [operation for operation in operations(app).values() if operation.method == "get"]
    for operation in sorted(reads, key=lambda read: read.path.count("{")):
        for given in list(_questions(operation, seen)):
            report.asked.add(operation.name)
            report.answers += 1
            try:
                async with conn.transaction(force_rollback=True):
                    _remember(await _ask(who, operation, given), seen)
            except Exception as error:
                said = str(error).partition("did not answer as declared: ")[2]
                report.faults[operation.name, NUMBER.sub("#", ID.sub("#", said)) or type(error).__name__].add(person)


async def _check_waiting(waiting: list[str], report: Report) -> None:
    async with await connect() as conn:
        while waiting:
            person = waiting.pop(0)
            async with nothing_stays(conn):
                if actor := await load_actor(db.db, person):
                    report.people += 1
                    await _check_person(conn, Caller(actor=actor), person, report)


async def _leave_holds() -> None:
    return None


async def check(people: int) -> Report:
    report = Report()
    async with await connect() as conn:
        waiting = [row["id"] for row in await Transaction(conn).query(PEOPLE, [people])]
    app.dependency_overrides[release_holds] = _leave_holds
    try:
        await asyncio.gather(*(_check_waiting(waiting, report) for _ in range(AT_ONCE)))
    finally:
        del app.dependency_overrides[release_holds]
    return report


def talk_to_nobody() -> list[str]:
    for name in os.environ.keys() - KEPT:
        del os.environ[name]
    os.environ.update({"NODE_ENV": "development", "LOG_SINK": "off"})
    refused: list[str] = []

    def refuse(event: str, _: tuple[Any, ...]) -> None:
        if event == "socket.connect":
            refused.append(event)
            raise PermissionError("The data check talks to nobody but the database")

    sys.addaudithook(refuse)
    return refused


def tell(report: Report) -> int:
    for (operation, problem), people in sorted(report.faults.items(), key=lambda fault: -len(fault[1])):
        print(f"{operation}: {problem} ({len(people)} people)")
    never = sorted(name for name, operation in operations(app).items() if operation.method == "get" and name not in report.asked)
    print(f"{report.people} people, {report.answers} answers, {len(report.faults) or 'no'} faults" + (f". Never asked: {', '.join(never)}" if never else ""))
    return 1 if report.faults else 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Reads what people would see from the database in DATABASE_URL and names what does not fit. Changes nothing.")
    parser.add_argument("--people", type=int, default=50, help="How many people, those who signed in last first")
    people = parser.parse_args().people
    refused = talk_to_nobody()
    with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
        report = asyncio.run(check(people))
    failed = tell(report)
    if refused:
        print(f"{len(refused)} attempts to reach another service were stopped. Tell the developers.")
    raise SystemExit(1 if refused else failed)


if __name__ == "__main__":
    main()
