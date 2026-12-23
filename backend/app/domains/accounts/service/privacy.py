from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one, update_row
from app.core.errors import fail
from app.domains.accounts.repo import accounts as repo
from app.domains.app_info.flags import require_privacy

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import PrivacyChanges
    from app.domains.accounts.types import Privacy

PRIVACY_COLS = (
    ("find_by_name", "name_searchable"),
    ("find_by_username", "find_by_username"),
    ("find_by_phone", "find_by_phone"),
    ("find_by_email", "find_by_email"),
)


async def is_junior(db: Db, user_id: str) -> bool:
    return bool(await maybe_one(db, repo.IS_JUNIOR, [user_id]))


async def read_privacy(db: Db, user_id: str) -> Privacy:
    require_privacy()
    rows = await db.query(repo.PRIVACY_GET, [user_id])
    if not rows:
        raise fail.not_found("Account")
    kids = await db.query(repo.PRIVACY_KIDS, [user_id])
    row = rows[0]
    return {
        "findByName": row["findByName"],
        "findByUsername": row["findByUsername"],
        "findByPhone": row["findByPhone"],
        "findByEmail": row["findByEmail"],
        "hasJunior": len(kids) > 0,
        "juniorNames": [k["name"] for k in kids],
    }


async def set_privacy(db: Db, user_id: str, changes: PrivacyChanges) -> Privacy:
    require_privacy()
    patch = {col: getattr(changes, key) for key, col in PRIVACY_COLS if getattr(changes, key) is not None}
    if not patch:
        return await read_privacy(db, user_id)
    if "everyone" in patch.values() and await is_junior(db, user_id):
        raise fail.forbidden("Juniors can be found by connections at most.", {"reason": "junior_cap"})
    await update_row(db, "users", user_id, patch)
    return await read_privacy(db, user_id)
