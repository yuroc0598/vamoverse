from __future__ import annotations

from typing import TYPE_CHECKING

from app.domains.students.repo import blocks as blocks_repo
from app.domains.students.service.blocks import provider_display_name, provider_user_id
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.core.db import Db


async def blocked_payment_text(db: Db, provider_id: str, payer_user_id: str) -> str | None:
    coach = await provider_user_id(db, provider_id)
    rows = await db.query(blocks_repo.BLOCKERS_SQL, [coach, payer_user_id, provider_id, payer_user_id])
    blockers = {r["blocker"] for r in rows}
    if not blockers:
        return None
    name = first_name(await provider_display_name(db, provider_id))
    if coach in blockers:
        return f"You can’t book with {name}."
    return f"You blocked {name}. Unblock to book."
