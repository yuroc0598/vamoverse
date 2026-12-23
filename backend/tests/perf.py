import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

import app.core.db as db_module


@asynccontextmanager
async def counted() -> AsyncIterator[list[tuple[str, float]]]:
    calls: list[tuple[str, float]] = []
    real = db_module._run

    async def watching(conn: Any, sql: str, params: Any = ()) -> Any:
        started = time.perf_counter()
        try:
            return await real(conn, sql, params)
        finally:
            calls.append((sql, (time.perf_counter() - started) * 1000))

    db_module._run = watching  # type: ignore
    try:
        yield calls
    finally:
        db_module._run = real


def table(calls: list[tuple[str, float]]) -> list[tuple[int, float, str]]:
    groups: dict[str, list[float]] = {}
    for sql, ms in calls:
        groups.setdefault(" ".join(sql.split()[:6]), []).append(ms)
    return sorted(((len(times), sum(times), key) for key, times in groups.items()), key=lambda row: (-row[0], -row[1]))


async def measure(label: str, run: Callable[[], Any]) -> tuple[int, float]:
    async with counted() as calls:
        await run()
    total = sum(ms for _, ms in calls)
    print(f"{label}: {len(calls)} queries, {total:.0f} ms")
    return len(calls), total


async def explain(database: db_module.Db, sql: str, params: list[Any]) -> str:
    rows = await database.query(f"EXPLAIN (ANALYZE, COSTS OFF) {sql}", params)
    return "\n".join(str(r["QUERY PLAN"]) for r in rows)
