import pytest

from app.core import db
from app.domains.schedule.service.offerings import create_offering
from tests import world


def _wish() -> dict:
    return {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 0,
        "methods": [],
        "startDate": world.in_days(3),
        "startTime": "10:00",
        "durationMinutes": 60,
    }


async def _counts(database: db.Db) -> tuple[int, int]:
    [offerings] = await database.query("SELECT count(*)::int AS n FROM offerings")
    [sessions] = await database.query("SELECT count(*)::int AS n FROM sessions")
    return offerings["n"], sessions["n"]


async def test_hooks_run_in_order_inside_the_offering_transaction(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    seen: list[str] = []

    async def _before(t: db.Db) -> None:
        [row] = await t.query("SELECT count(*)::int AS n FROM offerings")
        seen.append(f"before:{row['n']}")

    async def _after(t: db.Db, offering: dict) -> None:
        [row] = await t.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1", [offering["id"]])
        seen.append(f"after:{offering['id']}:{row['n']}")

    made = await create_offering(database, teacher["providerId"], _wish(), _after, _before)
    assert seen == ["before:0", f"after:{made['offering']['id']}:1"]
    assert made["sessionsCreated"] == 1
    assert await _counts(database) == (1, 1)


async def test_a_hook_refusal_rolls_back_the_offering_and_its_sessions(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")

    async def _refuse(t: db.Db) -> None:
        raise RuntimeError("slot taken")

    async def _after(t: db.Db, offering: dict) -> None:
        return None

    with pytest.raises(RuntimeError, match="slot taken"):
        await create_offering(database, teacher["providerId"], _wish(), _after, _refuse)
    assert await _counts(database) == (0, 0)


async def test_a_post_hook_error_rolls_back_and_omitting_the_hook_changes_nothing(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")

    async def _fail(t: db.Db, offering: dict) -> None:
        raise RuntimeError("place failed")

    async def _noop(t: db.Db) -> None:
        return None

    with pytest.raises(RuntimeError, match="place failed"):
        await create_offering(database, teacher["providerId"], _wish(), _fail, _noop)
    assert await _counts(database) == (0, 0)

    async def _plain(t: db.Db, offering: dict) -> None:
        return None

    made = await create_offering(database, teacher["providerId"], _wish(), _plain)
    assert made["sessionsCreated"] == 1
    assert await _counts(database) == (1, 1)
