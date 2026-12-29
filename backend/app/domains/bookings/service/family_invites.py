from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.repo import family_invites as repo
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.bookings.types import KnownChild


async def known_children(db: Db, provider_id: str, parent_user_id: str) -> list[KnownChild]:
    return [
        {"playerId": r["playerId"], "name": r["name"], "firstName": first_name(r["name"])}
        for r in await db.query(repo.KNOWN_CHILDREN, [provider_id, parent_user_id])
    ]
