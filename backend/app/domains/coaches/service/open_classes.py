from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.domains.coaches.repo import mypage as repo

if TYPE_CHECKING:
    from app.domains.coaches.types import OfferingVisibility


async def set_offering_visibility(db: Db, provider_id: str, offering_id: str, visible: bool) -> OfferingVisibility:
    if not await repo.own_offering(db, provider_id, offering_id):
        raise fail.not_found("Class")
    if visible:
        await repo.unhide_offering(db, provider_id, offering_id)
    else:
        await repo.hide_offering(db, provider_id, offering_id)
    return {"offeringId": offering_id, "visible": visible}
