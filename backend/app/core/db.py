import atexit
import os
import re
import tempfile
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping, Sequence
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Protocol
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import certifi
from psycopg import AsyncConnection, AsyncRawCursor
from psycopg.adapt import Loader
from psycopg.rows import dict_row
from psycopg.types.datetime import TimestamptzLoader
from psycopg_pool import AsyncConnectionPool

from app.core import json as codec
from app.core import settings
from app.core.errors import AppError
from app.core.unset import UNSET

Row = Any
CHANGES = re.compile(r"\b(INSERT|DELETE|MERGE)\b|(?<!FOR )(?<!KEY )\bUPDATE\b")


class NumberLoader(Loader):
    def load(self, data: Any) -> int | float:
        value = Decimal(bytes(data).decode())
        return int(value) if value == value.to_integral_value() else float(value)


class TextLoader(Loader):
    def load(self, data: Any) -> str:
        return bytes(data).decode()


class MillisecondLoader(TimestamptzLoader):
    def load(self, data: Any) -> datetime:
        value = super().load(data).astimezone(UTC)
        return value.replace(microsecond=value.microsecond // 1000 * 1000)


class Db(Protocol):
    async def query(self, sql: str, params: Sequence[Any] = ()) -> list[Row]: ...


def _param(value: Any) -> Any:
    if value is None or value is UNSET:
        return None
    if isinstance(value, str):
        if "\0" in value:
            raise AppError("invalid_input", "That text has a character we can’t save.")
        return value if value.isascii() else value.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    if isinstance(value, Mapping):
        return codec.text(value)
    if isinstance(value, list | tuple | set | frozenset):
        return [_param(item) for item in value]
    return value


async def _run(conn: AsyncConnection[Any], sql: str, params: Sequence[Any]) -> list[Row]:
    async with conn.cursor() as cur:
        await cur.execute(sql.encode(), [_param(value) for value in params] or None)
        return await cur.fetchall() if cur.description else []


class Transaction:
    def __init__(self, conn: AsyncConnection[Any]):
        self._conn = conn

    async def query(self, sql: str, params: Sequence[Any] = ()) -> list[Row]:
        return await _run(self._conn, sql, params)


async def configure(conn: AsyncConnection[Any]) -> None:
    for name in ("numeric", "int8", "float8", "float4"):
        conn.adapters.register_loader(name, NumberLoader)
    for name in ("date", "time"):
        conn.adapters.register_loader(name, TextLoader)
    conn.adapters.register_loader("timestamptz", MillisecondLoader)


CONNECTION: dict[str, Any] = {"autocommit": True, "cursor_factory": AsyncRawCursor, "row_factory": dict_row, "prepare_threshold": None}


def _root_certificate() -> str:
    given = settings.raw("PGSSL_CA")
    if not given:
        return certifi.where()
    handle, path = tempfile.mkstemp(prefix="vamo-pg-", suffix=".pem")
    with os.fdopen(handle, "w") as file:
        file.write(given)
    atexit.register(lambda: os.path.exists(path) and os.unlink(path))
    return path


def conninfo(dsn: str) -> str:
    url = urlsplit(dsn)
    query = dict(parse_qsl(url.query))
    if settings.raw("PGSSL") != "require" and query.get("sslmode") not in ("require", "verify-ca", "verify-full"):
        return dsn
    query["sslmode"] = "verify-full"
    query.setdefault("sslrootcert", _root_certificate())
    return urlunsplit(url._replace(query=urlencode(query)))


class Written:
    def __init__(self) -> None:
        self.anything = False


class Database(Db, Protocol):
    def tx(self) -> Any: ...


class PooledDatabase:
    def __init__(self, dsn: str, size: int):
        self._pool = AsyncConnectionPool(conninfo(dsn), min_size=min(1, size), max_size=size, open=False, configure=configure, kwargs=CONNECTION, timeout=60)

    async def open(self) -> None:
        await self._pool.open(wait=True)

    async def close(self) -> None:
        await self._pool.close()

    async def query(self, sql: str, params: Sequence[Any] = ()) -> list[Row]:
        async with self._pool.connection() as conn:
            return await _run(conn, sql, params)

    @asynccontextmanager
    async def tx(self) -> AsyncIterator[Transaction]:
        async with self._pool.connection() as conn, conn.transaction():
            yield Transaction(conn)


_main: Database | None = None
_scoped: ContextVar[Database | None] = ContextVar("database", default=None)
_written: ContextVar[Written | None] = ContextVar("written", default=None)


def use(database: Database | None) -> None:
    global _main
    _main = database


def scope(database: Database | None) -> None:
    _scoped.set(database)


def watch_writes() -> Written:
    written = Written()
    _written.set(written)
    return written


def _note_write() -> None:
    if written := _written.get():
        written.anything = True


def current() -> Database:
    database = _scoped.get() or _main
    if database is None:
        raise RuntimeError("The database is not open")
    return database


@asynccontextmanager
async def only_runner(key: int) -> AsyncIterator[bool]:
    conn = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), **CONNECTION)
    async with conn, conn.transaction():
        rows = await _run(conn, "SELECT pg_try_advisory_xact_lock($1) AS free", [key])
        yield rows[0]["free"]


@asynccontextmanager
async def opened(size: int) -> AsyncIterator[None]:
    database = PooledDatabase(os.environ["DATABASE_URL"], size)
    await database.open()
    use(database)
    try:
        yield
    finally:
        use(None)
        await database.close()


class _Handle:
    async def query(self, sql: str, params: Sequence[Any] = ()) -> list[Row]:
        if CHANGES.search(sql):
            _note_write()
        return await current().query(sql, params)


db: Db = _Handle()


@asynccontextmanager
async def tx() -> AsyncIterator[Db]:
    async with current().tx() as handle:
        yield handle
        _note_write()


def in_transaction(handle: Db) -> bool:
    return isinstance(handle, Transaction)


class _Rollback(Exception):
    pass


async def dry_run[T](run: Callable[[Db], Awaitable[T]]) -> T:
    out: list[T] = []
    try:
        async with tx() as handle:
            out.append(await run(handle))
            raise _Rollback
    except _Rollback:
        pass
    return out[0]


async def maybe_one(handle: Db, sql: str, params: Sequence[Any] = ()) -> Row | None:
    rows = await handle.query(sql, params)
    return rows[0] if rows else None


async def update_row(handle: Db, table: str, row_id: str, columns: Mapping[str, Any]) -> bool:
    given = {column: value for column, value in columns.items() if value is not UNSET}
    if not given:
        return False
    assignments = ", ".join(f"{column} = ${i + 2}" for i, column in enumerate(given))
    return bool(await handle.query(f"UPDATE {table} SET {assignments}, updated_at = now() WHERE id = $1 RETURNING id", [row_id, *given.values()]))
