from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.core.errors import fail
from app.domains.bookings.repo import pending_checkout as repo
from app.shared.pay_methods import collection_of
from app.shared.wording import PAY_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, PendingScope


def saves_card(open_pages: Sequence[Mapping[str, Any]], booking: Booking) -> bool:
    if open_pages:
        return all(page["purpose"] == "card_setup" for page in open_pages)
    return collection_of(pay_method=booking.get("payMethod"), card_timing=booking.get("cardTiming")) == "card_after"


async def refuse_while_checkout_pending(t: Db, scope: PendingScope) -> None:
    pending = await t.query(repo.REFUSE_WHILE_PENDING, [scope["bookingIds"], scope.get("orderId")])
    if pending:
        raise fail.conflict(PAY_COPY["cardStillProcessing"], {"reason": "card_checkout_pending"})
