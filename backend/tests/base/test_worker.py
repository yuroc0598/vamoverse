import asyncio
from datetime import UTC, datetime

import pytest

from app import jobs, worker
from app.core import clock, db


def test_due_picks_the_right_jobs() -> None:
    assert worker.due(datetime(2026, 1, 5, 10, 0, tzinfo=UTC)) == ["frequent"]
    assert worker.due(datetime(2026, 1, 5, 10, 7, tzinfo=UTC)) == ["hourly"]
    assert worker.due(datetime(2026, 1, 5, 10, 3, tzinfo=UTC)) == []


async def test_frequent_runs_clean(database: db.Db) -> None:
    assert await worker.run_once("frequent") is True
    result = await jobs.run_job("frequent")
    assert "pruned" not in result
    assert set(result) == {"expiredHolds", "expiredEventHolds", "expiredMoves", "dayBefore", "payments", "reminders", "delivered"}


async def test_two_runners_share_one_job(database: db.Db) -> None:
    first, second = await asyncio.gather(worker.run_once("frequent"), worker.run_once("frequent"))
    assert (first, second) == (True, True)


async def test_two_runners_run_the_job_exactly_once(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = 0
    real = worker.run_job

    async def counting(name: str) -> dict:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.3)
        return await real(name)

    monkeypatch.setattr(worker, "run_job", counting)
    first, second = await asyncio.gather(worker.run_once("frequent"), worker.run_once("frequent"))
    assert (first, second, calls) == (True, True, 1)


async def test_unknown_job_fails(database: db.Db) -> None:
    assert await worker.run_once("nope") is False


async def test_hourly_runs_clean(database: db.Db) -> None:
    clock.pin(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    try:
        assert await worker.run_once("hourly") is True
    finally:
        clock.pin(None)
