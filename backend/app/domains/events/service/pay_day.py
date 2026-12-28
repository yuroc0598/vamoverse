from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.events.service.refunds import refund_first_starts_at, refund_settings_for
from app.shared.due_day import due_day

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, RegistrationRow


async def pay_day(t: Db, event: EventRow, reg: RegistrationRow) -> datetime | None:
    first = await refund_first_starts_at(t, event, reg)
    if first is None:
        return None
    days, _ = refund_settings_for(event, reg)
    return due_day(first - timedelta(days=days), reg["owedSince"], event["timezone"], first if reg["payMethod"] == "cash" else None)
