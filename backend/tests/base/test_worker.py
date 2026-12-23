import asyncio
from datetime import UTC, datetime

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
    assert set(result) == {"expiredHolds", "expiredEventHolds", "dayBefore", "payments", "reminders", "delivered"}


async def test_two_runners_share_one_job(database: db.Db) -> None:
    first, second = await asyncio.gather(worker.run_once("frequent"), worker.run_once("frequent"))
    assert (first, second) == (True, True)


async def test_unknown_job_fails(database: db.Db) -> None:
    assert await worker.run_once("nope") is False


async def test_hourly_runs_clean(database: db.Db) -> None:
    clock.pin(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    try:
        assert await worker.run_once("hourly") is True
    finally:
        clock.pin(None)
