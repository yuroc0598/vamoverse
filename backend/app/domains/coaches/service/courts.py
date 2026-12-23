from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Literal

from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.coaches.repo import courts as repo

if TYPE_CHECKING:
    from app.domains.coaches.types import Court


async def list_courts(db: Db, provider_id: str, *, active_only: bool | None = None, order: Literal["name", "manual"] | None = None) -> list[Court]:
    return await repo.list_courts(db, provider_id, active_only=bool(active_only), manual_order=order == "manual")


async def get_court(db: Db, provider_id: str, court_id: str) -> Court | None:
    return await repo.get_court(db, provider_id, court_id)


async def add_court(db: Db, provider_id: str, court: Mapping[str, Any]) -> Court:
    return await repo.add_court(db, provider_id, court)


async def replace_court(db: Db, provider_id: str, court_id: str, court: Mapping[str, Any]) -> Court:
    saved = await repo.replace_court(db, provider_id, court_id, court)
    if saved is None:
        raise fail.not_found("Court")
    return saved


async def change_court(provider_id: str, court_id: str, changes: Mapping[str, Any]) -> Court:
    async with tx() as t:
        court = await repo.get_court(t, provider_id, court_id, lock=True)
        return await replace_court(t, provider_id, court_id, {**(court or {}), **changes})


async def reorder_courts(db: Db, provider_id: str, court_ids: list[str]) -> list[Court]:
    if len(court_ids) != len(set(court_ids)) or set(court_ids) != await repo.owned_ids(db, provider_id):
        raise fail.bad_request("Send every home court once, in the new order.", {"reason": "courts_reorder_mismatch"})
    await repo.reorder(db, provider_id, court_ids)
    return await list_courts(db, provider_id, order="manual")


async def delete_court(db: Db, provider_id: str, court_id: str) -> bool:
    return await repo.delete_court(db, provider_id, court_id)
