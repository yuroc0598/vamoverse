from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text as textmod
from app.domains.payments.service.stopped import payment_stopped_for
from app.shared.format_money import format_money
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.payments.types import OrderItem, OrderRow, OrderSummary


async def summarize_order(db: Db, order: OrderRow, items: list[OrderItem], players: str, family: bool = True) -> OrderSummary:
    total_cents = sum(i["priceCents"] + i["feeCents"] for i in items)
    if all(i["priceCents"] == items[0]["priceCents"] and i["feeCents"] == 0 for i in items):
        text = textmod.fill(ORDER_COPY["playersEach"], each=format_money(items[0]["priceCents"]))
    else:
        text = ORDER_COPY["players"]
    text = textmod.fill(text, players=players, amount=format_money(total_cents))
    return {
        "id": order["id"],
        "totalCents": total_cents,
        "totalText": format_money(total_cents),
        "playersText": players,
        "text": text,
        "paymentStopped": await payment_stopped_for(db, "order", order["id"], "open") if family else None,
    }
