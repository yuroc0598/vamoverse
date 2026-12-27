import asyncio

import pytest

from app import jobs, worker
from app.core import db, settings
from app.core.db import MINE, RENEW, LeaseLost, leased_runner, mine
from app.core.isolate import isolated_step
from tests import world


def _force_local() -> None:
    settings.override({"DATABASE_URL": "postgres://postgres@127.0.0.1:5433/postgres", "NODE_ENV": "test"})
    assert settings.is_local_dev_database()


async def _expire(job: str) -> None:
    await db.db.query("UPDATE worker_leases SET expires_at = now() - make_interval(secs => 1) WHERE job = $1", [job])


async def _holder(job: str) -> str | None:
    rows = await db.db.query("SELECT holder FROM worker_leases WHERE job = $1", [job])
    return rows[0]["holder"] if rows else None


async def test_local_two_runners_run_the_job_exactly_once(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _force_local()
    calls = 0
    real = worker.run_job

    async def counting(name: str) -> dict:
        nonlocal calls
        calls += 1
        return await real(name)

    monkeypatch.setattr(worker, "run_job", counting)
    first, second = await asyncio.gather(worker.run_once("frequent"), worker.run_once("frequent"))
    assert (first, second, calls) == (True, True, 1)


async def test_local_lease_renews_past_its_end(database: db.Db) -> None:
    _force_local()
    async with leased_runner(424201, lease_s=1) as free:
        assert free is True
        [first] = await db.db.query("SELECT expires_at FROM worker_leases WHERE job = '424201'")
        await _expire("424201")
        assert await mine() is False
        for _ in range(100):
            if await mine():
                break
            await asyncio.sleep(0.05)
        assert await mine() is True
        [second] = await db.db.query("SELECT expires_at FROM worker_leases WHERE job = '424201'")
        assert second["expires_at"] > first["expires_at"]


async def test_local_second_runner_refused_while_held(database: db.Db) -> None:
    _force_local()
    async with leased_runner(424204, lease_s=60) as first_free:
        assert first_free is True
        holder = await _holder("424204")
        async with leased_runner(424204, lease_s=60) as second_free:
            assert second_free is False
        assert await mine() is True
        assert await _holder("424204") == holder


async def test_local_stalled_heartbeat_loses_the_lease(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _force_local()

    async def _silent(job: str, holder: str, lease_s: float, stop: asyncio.Event) -> None:
        await stop.wait()

    monkeypatch.setattr(db, "_beating", _silent)
    async with leased_runner(424206, lease_s=1) as free:
        assert free is True
        await asyncio.sleep(1.5)
        assert await mine() is False
        async with leased_runner(424206, lease_s=60) as second_free:
            assert second_free is True
            assert await mine() is True


async def test_local_loser_exit_keeps_the_new_holder(database: db.Db) -> None:
    _force_local()
    old = leased_runner(424205, lease_s=60)
    assert await old.__aenter__() is True
    old_holder = await _holder("424205")
    assert old_holder is not None
    await _expire("424205")
    new = leased_runner(424205, lease_s=60)
    assert await new.__aenter__() is True
    new_holder = await _holder("424205")
    assert new_holder is not None and new_holder != old_holder
    assert await db.db.query(MINE, ["424205", old_holder]) == []
    assert await db.db.query(MINE, ["424205", new_holder]) != []
    [before] = await db.db.query("SELECT expires_at FROM worker_leases WHERE job = '424205'")
    await db.db.query(RENEW, ["424205", old_holder, 60])
    [after] = await db.db.query("SELECT expires_at FROM worker_leases WHERE job = '424205'")
    assert after["expires_at"] == before["expires_at"]
    await old.__aexit__(None, None, None)
    assert await mine() is True
    assert await _holder("424205") == new_holder
    await new.__aexit__(None, None, None)
    assert await _holder("424205") is None


async def test_local_concurrent_takes_elect_exactly_one(database: db.Db) -> None:
    _force_local()
    won: list[str | None] = []
    go = asyncio.Barrier(10)
    done = asyncio.Barrier(10)

    async def racer() -> None:
        await go.wait()
        async with leased_runner(424207, lease_s=60) as free:
            if free:
                won.append(await _holder("424207"))
            await done.wait()

    await asyncio.gather(*[racer() for _ in range(10)])
    assert len(won) == 1
    assert await _holder("424207") is None


async def test_local_dead_worker_frees_the_row(database: db.Db) -> None:
    _force_local()
    await db.db.query("INSERT INTO worker_leases (job, holder, expires_at) VALUES ('424202', 'dead', now() + make_interval(secs => 3600))")
    async with leased_runner(424202, lease_s=60) as free:
        assert free is False
    await _expire("424202")
    async with leased_runner(424202, lease_s=60) as free:
        assert free is True


async def test_local_lost_lease_stops_the_job(database: db.Db) -> None:
    _force_local()
    async with leased_runner(424203, lease_s=60) as free:
        assert free is True
        await db.db.query("DELETE FROM worker_leases WHERE job = '424203'")
        with pytest.raises(LeaseLost):
            await isolated_step("frequent", "probe", lambda: asyncio.sleep(0))
        with pytest.raises(LeaseLost):
            await jobs.run_job("frequent")


async def test_local_money_step_runs_once(database: db.Db) -> None:
    _force_local()
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', cancel_window_hours = 72 WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["card"], audience="juniors")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await world.booked(parent, row["id"], playerIds=[junior["id"]], method="card")
    bid = made["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due', card_timing = 'day_before' WHERE id = $1", [bid])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = $1", [row["id"]])
    first, second = await asyncio.gather(worker.run_once("frequent"), worker.run_once("frequent"))
    assert (first, second) == (True, True)
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [bid])
    assert n["n"] == 1
