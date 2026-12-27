from __future__ import annotations

from typing import Any

from app.core import db
from app.core.db import Db
from app.domains.bookings.service.move_cards import build_card, get_move_cards
from tests import world


class CountingDb:
    def __init__(self, inner: Db) -> None:
        self._inner = inner
        self.queries = 0

    async def query(self, *args: Any, **kwargs: Any) -> Any:
        self.queries += 1
        return await self._inner.query(*args, **kwargs)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


async def _world(database: db.Db, n_changes: int) -> tuple[dict, list[str]]:
    teacher = await world.coach("Alex Rivera")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight")
    [grow] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"], leo["id"]])
    ids = []
    for n in range(n_changes):
        [row] = await database.query(
            "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
            " VALUES ($1, 'class', 'coach', $2, $3, now() + interval '1 day') RETURNING id",
            [f"chg_batch{n}_{grow['id']}"[:32], teacher["userId"], teacher["providerId"]],
        )
        await database.query(
            "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
            " VALUES ($1, $2, $3, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
            " now() + interval '9 days', now() + interval '9 days 1 hour')",
            [f"mdt_batch{n}_{grow['id']}"[:32], row["id"], grow["id"]],
        )
        await database.query(
            "INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $4), ($1, $3, $4)",
            [row["id"], noah["id"], leo["id"], parent["userId"]],
        )
        ids.append(row["id"])
    return teacher, ids


async def _count(database: db.Db, teacher: dict, ids: list[str]) -> tuple[int, dict]:
    counting = CountingDb(database)
    cards = await get_move_cards(counting, ids, teacher["userId"])  # type: ignore[arg-type]
    return counting.queries, cards


async def test_card_batch_cost_is_fixed(database: db.Db) -> None:
    teacher, one = await _world(database, 1)
    n1, cards1 = await _count(database, teacher, one)
    assert len(cards1) == 1
    _, twenty = await _world(database, 20)
    n20, cards20 = await _count(database, teacher, twenty)
    assert len(cards20) == 20
    assert n20 == n1
    assert n1 <= 16


async def test_batched_card_matches_single_card(database: db.Db) -> None:
    from app.domains.bookings.repo import move_requests as repo

    teacher, ids = await _world(database, 1)
    [change] = await database.query(repo.GET_CHANGE, [ids[0]])
    viewer = {"kind": "coach", "userId": teacher["userId"]}
    single = await build_card(database, change, viewer)
    batched = (await get_move_cards(database, ids, teacher["userId"]))[ids[0]]
    assert batched == single
