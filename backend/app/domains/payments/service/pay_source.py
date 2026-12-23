from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.payments.repo import pay_source as repo

if TYPE_CHECKING:
    from app.domains.payments.types import PayMethodSource


async def load_pay_method_source(db: Db, provider_id: str) -> PayMethodSource:
    row = await maybe_one(db, repo.LOAD_SOURCE, [provider_id])
    if row is None:
        raise fail.not_found("Coach")
    return row
