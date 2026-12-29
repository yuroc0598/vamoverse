import re
from typing import Any

import pytest

from app.core import db
from app.core.db import tx
from app.domains.chat.repo import adult_group_lifecycle as repo
from app.domains.chat.service import adult_group_lifecycle as lifecycle
from app.domains.chat.service import aliases


async def _spread(database: db.Db) -> list[str]:
    picked: list[str] = []
    seen: set[int] = set()
    for i in range(400):
        [stripe] = await lifecycle.stripes_of(database, [f"usr_stripe_{i}"])
        if stripe not in seen and len(picked) < 4:
            seen.add(stripe)
            picked.append(f"usr_stripe_{i}")
    return picked


class _Recording:
    def __init__(self, inner: Any, log: list) -> None:
        self._inner = inner
        self._log = log

    async def query(self, text: str, params: Any = None) -> Any:
        self._log.append({"text": text, "params": params})
        return await self._inner.query(text, params)


async def test_stripe_class_differs_and_covers_negative_hashes(database: db.Db) -> None:

    assert repo.STRIPE_CLASS != aliases.GROUP_ALIAS_LOCK_CLASS
    negatives = await database.query(
        "SELECT 'usr_neg_' || g AS id, hashtext('usr_neg_' || g) AS raw FROM generate_series(1, 200) g WHERE hashtext('usr_neg_' || g) < 0 LIMIT 5"
    )
    assert len(negatives) > 0
    stripes = await lifecycle.stripes_of(database, [row["id"] for row in negatives])
    assert all(0 <= s < 256 for s in stripes)
    assert stripes == sorted({((row["raw"] % 256) + 256) % 256 for row in negatives})


async def test_stripes_dedupe_and_sort(database: db.Db) -> None:
    ids = await _spread(database)
    mixed = [*ids, *ids][::-1]
    assert await lifecycle.stripes_of(database, mixed) == sorted(set(await lifecycle.stripes_of(database, ids)))
    assert len(await lifecycle.stripes_of(database, mixed)) == len(ids)


async def test_wait_fails_before_any_statement_when_no_whole_millisecond_remains(database: db.Db) -> None:
    ids = await _spread(database)
    log: list = []
    calls = [0, 50, 99.6]
    seen = {"n": 0}

    def now() -> float:
        value = calls[min(seen["n"], len(calls) - 1)]
        seen["n"] += 1
        return value

    async with tx() as t:
        with pytest.raises(Exception) as caught:
            await lifecycle.acquire_stripes(_Recording(t, log), ids, "shared", {"budgetMs": 100, "reason": "adult_groups_busy", "now": now})
    assert getattr(caught.value, "code", None) == "unavailable"
    assert getattr(caught.value, "details", {}).get("reason") == "adult_groups_busy"
    timeouts = [entry["params"][0] for entry in log if "set_config('lock_timeout'" in entry["text"]]
    assert timeouts == ["50ms"]
    assert "0ms" not in timeouts
    assert len([entry for entry in log if "pg_advisory_xact_lock_shared" in entry["text"]]) == 1


async def test_wait_rounds_fractional_remainder_up(database: db.Db) -> None:
    ids = (await _spread(database))[:2]
    log: list = []
    calls = [0, 10.2, 20.7]
    seen = {"n": 0}

    def now() -> float:
        value = calls[min(seen["n"], len(calls) - 1)]
        seen["n"] += 1
        return value

    async with tx() as t:
        await lifecycle.acquire_stripes(_Recording(t, log), ids, "shared", {"budgetMs": 100, "reason": "adult_groups_busy", "now": now})
    timeouts = [str(entry["params"][0]) for entry in log if "set_config('lock_timeout'" in entry["text"]]
    assert timeouts[:2] == ["90ms", "80ms"]
    for value in timeouts[:2]:
        whole = int(value.removesuffix("ms"))
        assert whole >= 1 and whole <= 100


async def test_wait_restores_lock_timeout(database: db.Db) -> None:
    ids = await _spread(database)
    [before] = await database.query("SELECT current_setting('lock_timeout') AS v")
    async with tx() as t:
        [inside_before] = await t.query("SELECT current_setting('lock_timeout') AS v")
        await lifecycle.acquire_stripes(t, ids, "exclusive", {"budgetMs": 5000, "reason": "deletion_busy"})
        [inside_after] = await t.query("SELECT current_setting('lock_timeout') AS v")
        assert inside_after["v"] == inside_before["v"]
    [after] = await database.query("SELECT current_setting('lock_timeout') AS v")
    assert after["v"] == before["v"]


async def test_only_deadlock_and_serialization_are_rollbacks() -> None:
    assert lifecycle.is_rolled_back({"code": "40P01"}) is True
    assert lifecycle.is_rolled_back({"code": "40001"}) is True
    assert lifecycle.is_rolled_back({"code": "55P03"}) is False
    assert lifecycle.is_rolled_back(Exception("network")) is False


class _FakeDb:
    def __init__(self, fail_on: str) -> None:
        self._fail_on = fail_on

    async def query(self, text: str, params: Any = None) -> Any:

        if re.search(self._fail_on, text):
            error = Exception("canceling statement due to lock timeout")
            error.code = "55P03"  # type: ignore[attr-defined]
            raise error
        if "hashtext" in text:
            return [{"s": 7}]
        if "current_setting" in text:
            return [{"v": "200ms"}]
        return []


async def test_stripe_lock_timeout_maps_to_busy_reason() -> None:
    with pytest.raises(Exception) as shared:
        await lifecycle.acquire_stripes(_FakeDb("pg_advisory_xact_lock_shared"), ["u1"], "shared", {"budgetMs": 1000, "reason": "adult_groups_busy"})
    assert getattr(shared.value, "code", None) == "unavailable"
    with pytest.raises(Exception) as exclusive:
        await lifecycle.acquire_stripes(_FakeDb("pg_advisory_xact_lock\\("), ["u1"], "exclusive", {"budgetMs": 1000, "reason": "deletion_busy"})
    assert getattr(exclusive.value, "details", {}).get("reason") == "deletion_busy"
    try:
        await lifecycle.acquire_stripes(_FakeDb("current_setting"), ["u1"], "shared", {"budgetMs": 1000, "reason": "adult_groups_busy"})
        raise AssertionError("should have raised")
    except Exception as seen:
        assert seen is not None and getattr(seen, "code", None) == "55P03"
