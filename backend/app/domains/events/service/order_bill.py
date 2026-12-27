from __future__ import annotations

from app.core.db import Db
from app.domains.events.repo import order_bill as repo


async def open_bill(t: Db, registration_ids: list[str]) -> dict[str, int]:
    return {row["id"]: row["cents"] for row in await t.query(repo.OPEN_BILL, [registration_ids])}
