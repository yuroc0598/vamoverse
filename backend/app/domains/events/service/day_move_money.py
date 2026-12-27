from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from app.core.db import Db
from app.domains.events.repo import day_move as repo
from app.domains.events.service.withdrawals import remove_signup_day

if TYPE_CHECKING:
    from app.domains.bookings.types import MoneyBack
    from app.domains.settlement.types import Effects


async def day_back_for(t: Db, reg: dict[str, Any], day_id: str) -> MoneyBack:
    if reg.get("paymentStatus") not in ("paid", "paid_external"):
        return {"totalCents": 0, "lines": [{"way": "nothing", "method": None, "priceCents": 0, "cardFeeCents": 0, "lessons": 0}]}
    await t.query("SAVEPOINT day_back_quote")
    try:
        quote = await remove_signup_day(t, reg["id"], day_id, None, reg["bookedByUserId"])
    finally:
        await t.query("ROLLBACK TO SAVEPOINT day_back_quote")
        await t.query("RELEASE SAVEPOINT day_back_quote")
    s4 = cast("dict[str, Any]", quote)
    if s4.get("back"):
        return s4["back"]
    refunded = quote["refundedCents"]
    share = quote["shareCents"]
    method = reg.get("payMethod")
    method = method if method in ("venmo", "zelle", "cash") else None
    if method is None:
        price = min(share, refunded)
        return {"totalCents": refunded, "lines": [{"way": "card", "method": None, "priceCents": price, "cardFeeCents": max(0, refunded - price), "lessons": 0}]}
    return {"totalCents": share, "lines": [{"way": "coach_sends", "method": method, "priceCents": share, "cardFeeCents": 0, "lessons": 0}]}


async def take_off_day_reg(t: Db, change_id: str, note: str | None, by_user_id: str, reg: dict[str, Any], day_id: str, date_id: str) -> Effects:
    from app.domains.bookings.service.move_cards import store_back_for_date

    back = await day_back_for(t, reg, day_id)
    done = await remove_signup_day(t, reg["id"], day_id, note, by_user_id)
    await t.query(repo.MARK_REG_OFF, [reg["id"], change_id])
    await store_back_for_date(t, change_id, reg["playerId"], date_id, back)
    return done["effects"]
