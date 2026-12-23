from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import text
from app.core.db import Db, tx
from app.domains.bookings.service.access import require_player_side
from app.domains.bookings.service.charges import change_booking_method
from app.domains.payments.service.core import expire_checkouts
from app.shared.wording import BOOKING_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import PayMethodChanged


async def change_pay_method(db: Db, actor: Actor, booking_id: str, link: str | None, method: Literal["venmo", "zelle", "cash"]) -> PayMethodChanged:
    await require_player_side(db, actor, booking_id, link, "pay")
    async with tx() as t:
        outcome = await change_booking_method(t, booking_id, method)
    await expire_checkouts(outcome["pages"])
    changed = outcome["booking"]
    assert changed is not None
    return {"booking": changed, "message": text.fill(BOOKING_COPY["methodChanged"], method=PAY_METHOD_LABELS[method])}
