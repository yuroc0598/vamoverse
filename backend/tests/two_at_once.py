import asyncio
import time
from contextlib import AsyncExitStack
from typing import Any

from app.core import db as _db
from app.core.db import tx


class _Abort(Exception):
    pass


class Held:
    def __init__(self) -> None:
        self._stack = AsyncExitStack()
        self.tx: Any = None

    async def __aenter__(self) -> Any:
        self.tx = await self._stack.enter_async_context(tx())
        return self.tx

    async def commit(self) -> None:
        await self._stack.aclose()

    async def abort(self) -> None:
        try:
            raise _Abort()
        except _Abort as error:
            await self._stack.__aexit__(type(error), error, error.__traceback__)


async def waits_for_a_lock(pattern: str, limit: float = 5.0) -> bool:
    until = time.monotonic() + limit
    like = f"%{pattern}%"
    while time.monotonic() < until:
        rows = await _db.db.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1",
            [like],
        )
        if rows[0]["n"] > 0:
            return True
        await asyncio.sleep(0.01)
    return False


async def deadlock_count() -> int:
    rows = await _db.db.query("SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()")
    return rows[0]["n"]


async def gather_capped(n: int, *coros: Any) -> list:
    sem = asyncio.Semaphore(n)

    async def one(coro: Any) -> Any:
        async with sem:
            return await coro

    return await asyncio.gather(*(one(coro) for coro in coros), return_exceptions=True)
