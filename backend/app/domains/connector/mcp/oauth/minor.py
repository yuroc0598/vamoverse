from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.domains.accounts.service.players import age_on, effective_birth_date
from app.domains.connector.mcp.repo import oauth as repo
from app.shared.time import today_in

if TYPE_CHECKING:
    from app.domains.connector.types import ConsentBlock


async def consent_block_for(db: Db, user_id: str) -> ConsentBlock:
    row = await maybe_one(db, repo.CONSENT_BLOCK_FOR, [user_id])
    if row is None:
        return {"blocked": True, "reason": "setup_required"}
    if not row["onboarded"]:
        return {"blocked": True, "reason": "setup_required"}
    if not row["adultConfirmed"]:
        return {"blocked": True, "reason": "minor_consent_required"}
    if row["guardianUserId"] is not None:
        return {"blocked": True, "reason": "minor_consent_required"}
    born = effective_birth_date(row)
    if born is not None and age_on(born, today_in("America/Los_Angeles")) < 18:
        return {"blocked": True, "reason": "minor_consent_required"}
    return {"blocked": False}
