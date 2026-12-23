from __future__ import annotations

from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.accounts.service.first_join import record_group_first_join, tombstone_group_removal
from app.domains.accounts.service.players import player_ratings
from app.domains.accounts.types import RatingColumns
from app.domains.students.repo import groups as repo
from app.shared.format import rating_value_text
from app.shared.wording import RATING_SYSTEM_LABELS, TIER_LABELS


def rating_text(p: RatingColumns) -> str | None:
    ratings = player_ratings(p)
    if ratings:
        return f"{RATING_SYSTEM_LABELS[ratings[0]['system']]} {rating_value_text(ratings[0]['system'], ratings[0]['value'])}"
    tier = p.get("tier")
    return TIER_LABELS[tier] if tier else None


async def require_students(db: Db, provider_id: str, player_ids: list[str]) -> list[str]:
    unique = list(dict.fromkeys(player_ids))
    rows = await db.query(repo.REQUIRE_STUDENTS_SQL, [provider_id, unique])
    if len(rows) != len(unique):
        raise fail.not_found("Student")
    return unique


async def _require_group(db: Db, provider_id: str, group_id: str) -> None:
    if await maybe_one(db, repo.REQUIRE_GROUP_SQL, [group_id, provider_id]) is None:
        raise fail.not_found("Group")


async def rename_group(db: Db, provider_id: str, group_id: str, name: str) -> None:
    await _require_group(db, provider_id, group_id)
    await db.query(repo.RENAME_GROUP_SQL, [group_id, name])
    await db.query(repo.RENAME_GROUP_THREAD_SQL, [group_id, name])


async def delete_group(db: Db, provider_id: str, group_id: str) -> None:
    await _require_group(db, provider_id, group_id)
    await db.query(repo.DELETE_GROUP_SQL, [group_id])


async def add_to_group(db: Db, provider_id: str, group_id: str, player_ids: list[str]) -> None:
    await _require_group(db, provider_id, group_id)
    players = await require_students(db, provider_id, player_ids)
    async with tx() as t:
        await t.query(repo.ADD_GROUP_MEMBERS_SQL, [group_id, players])
        await record_group_first_join(t, group_id, players)


async def remove_from_group(db: Db, provider_id: str, group_id: str, player_ids: list[str]) -> None:
    await _require_group(db, provider_id, group_id)
    async with tx() as t:
        await tombstone_group_removal(t, group_id, player_ids)
        await t.query(repo.REMOVE_GROUP_MEMBERS_SQL, [group_id, player_ids])
