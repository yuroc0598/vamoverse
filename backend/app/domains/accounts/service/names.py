from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.domains.accounts.repo import names as repo

if TYPE_CHECKING:
    from app.domains.accounts.types import ReaderName


async def reader_names(db: Db, reader_id: str, user_ids: list[str]) -> dict[str, ReaderName]:
    unique = list(dict.fromkeys(user_ids))
    if not unique:
        return {}
    rows = await db.query(repo.TWIN_NAMES_SQL, [unique])
    return {r["userId"]: {"name": r["name"], "username": r["username"], "showUsername": bool(r["twin"])} for r in rows}


async def child_name_for(db: Db, reader_id: str, player_id: str) -> str | None:
    row = await maybe_one(db, repo.CHILD_NAME_SQL, [reader_id, player_id])
    return row["name"] if row else None
