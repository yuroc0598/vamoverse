from app.core import db
from app.core.db import tx
from app.core.ratelimit import bump, consume, is_limited, try_consume


async def _count(key: str) -> int:
    rows = await db.db.query("SELECT count FROM rate_limits WHERE key = $1", [key])
    return rows[0]["count"] if rows else 0


async def test_try_consume_increments_only_below_the_limit_and_never_charges_a_refusal(database: db.Db) -> None:
    assert await try_consume(db.db, "k", 2, 3600) is True
    assert await try_consume(db.db, "k", 2, 3600) is True
    assert await try_consume(db.db, "k", 2, 3600) is False
    assert await try_consume(db.db, "k", 2, 3600) is False
    assert await _count("k") == 2


async def test_a_fresh_window_starts_once_the_old_one_elapsed(database: db.Db) -> None:
    assert await try_consume(db.db, "k", 1, 3600) is True
    await db.db.query("UPDATE rate_limits SET window_start = now() - interval '2 hours' WHERE key = 'k'")
    assert await try_consume(db.db, "k", 1, 3600) is True
    assert await _count("k") == 1
    assert await try_consume(db.db, "k", 1, 3600) is False


async def test_refusal_inside_a_savepoint_charges_no_earlier_counter(database: db.Db) -> None:
    await db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('b', now(), 1)")
    async with tx() as t:
        await t.query("SAVEPOINT s")
        first = await try_consume(t, "a", 1, 3600)
        second = first and (await try_consume(t, "b", 1, 3600))
        if not (first and second):
            await t.query("ROLLBACK TO SAVEPOINT s")
        await t.query("RELEASE SAVEPOINT s")
        assert [first, second] == [True, False]
    assert await _count("a") == 0
    assert await _count("b") == 1


async def test_consume_bump_and_is_limited_behave_as_before(database: db.Db) -> None:
    assert await consume(db.db, "c", 1, 3600) is True
    assert await consume(db.db, "c", 1, 3600) is False
    assert await is_limited(db.db, "c", 1, 3600) is True
    assert await bump(db.db, "d", 3600) == 1
    assert await bump(db.db, "d", 3600) == 2
