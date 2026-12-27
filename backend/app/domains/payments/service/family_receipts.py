from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.text import fill
from app.domains.payments.repo import family_receipts as repo
from app.domains.payments.service.orders import players_text
from app.shared.format_money import format_money
from app.shared.wording import PAY_METHOD_LABELS, RECEIPT_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import Receipt


async def family_receipts(db: Db, user_id: str) -> list[Receipt]:
    card = await db.query(repo.CARD_RECEIPTS, [user_id])
    outside = await db.query(repo.OUTSIDE_RECEIPTS, [user_id])
    rows = sorted([*card, *outside], key=lambda r: r["paidAt"], reverse=True)[:100]
    out: list[Receipt] = []
    for r in rows:
        method = r.get("method")
        how = PAY_METHOD_LABELS.get(method, method) if method else RECEIPT_COPY["notRecorded"]
        item: Receipt = {
            "id": r["key"],
            "paidAt": r["paidAt"],
            "title": f"{r['title']} · {players_text(list(dict.fromkeys(r['names'])))}",
            "amountCents": r["cents"],
            "amountText": format_money(r["cents"]),
            "how": how if isinstance(how, str) else RECEIPT_COPY["notRecorded"],
            "providerName": r["providerName"],
            "refundedText": fill(RECEIPT_COPY["refunded"], amount=format_money(r["refunded"])) if r["refunded"] > 0 else None,
            "link": f"/b/{r['bookingId']}" if r["bookingId"] else f"/r/{r['registrationId']}",
        }
        out.append(item)
    return out
