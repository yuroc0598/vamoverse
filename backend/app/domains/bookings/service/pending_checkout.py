from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.domains.bookings.repo import pending_checkout as repo
from app.shared.wording import PAY_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import PendingScope


async def refuse_while_checkout_pending(t: Db, scope: PendingScope) -> None:
    pending = await t.query(repo.REFUSE_WHILE_PENDING, [scope["bookingIds"], scope.get("orderId")])
    if pending:
        raise fail.conflict(PAY_COPY["cardStillProcessing"], {"reason": "card_checkout_pending"})
