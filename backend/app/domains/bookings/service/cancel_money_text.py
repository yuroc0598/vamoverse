from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.text import fill
from app.domains.bookings.service.records import pct
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.wording import CANCEL_MONEY_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import RosterRow


def cancel_money_text(r: RosterRow) -> str | None:
    if r["status"] not in ("cancelled", "late_cancelled"):
        return None
    who = first_name(r["contactName"])
    price = r["priceCents"]
    late = r["status"] == "late_cancelled"
    if r["packagePurchaseId"]:
        return CANCEL_MONEY_COPY["prepaidUsed"] if late else CANCEL_MONEY_COPY["prepaidBack"]
    claim = r["claimCents"] or 0
    if claim > 0:
        back = r["claimBackCents"] or 0
        if not late:
            return fill(CANCEL_MONEY_COPY["claimBack"], who=who, amount=format_money(claim))
        if back <= 0:
            return fill(CANCEL_MONEY_COPY["claimKeptAll"], fee=format_money(claim), amount=format_money(claim))
        return fill(
            CANCEL_MONEY_COPY["claimKept"], fee=format_money(claim - back), amount=format_money(claim), kept=format_money(claim - back), back=format_money(back)
        )
    if r["payMethod"] == "card" and (r["paymentStatus"] == "refunded" or r["cardBackCents"] > 0):
        back = r["cardBackCents"]
        out = back - r["cardFeeBackCents"]
        kept = price - out
        if not late:
            return fill(CANCEL_MONEY_COPY["cardBack"], who=who, back=format_money(back), out=format_money(out))
        if back <= 0:
            return fill(CANCEL_MONEY_COPY["cardKeptOnly"], kept=format_money(kept))
        return fill(CANCEL_MONEY_COPY["cardKept"], kept=format_money(kept), who=who, back=format_money(back), out=format_money(out))
    if r["payMethod"] == "card" and r["paymentStatus"] == "paid" and late:
        return fill(CANCEL_MONEY_COPY["cardKeptOnly"], kept=format_money(price))
    if r["paymentStatus"] == "paid_external":
        back = r["refundOpenCents"] + r["refundSentCents"]
        method = r["refundOpenMethod"] or r["refundSentMethod"] or r["payMethod"] or "cash"
        if not late:
            return fill(CANCEL_MONEY_COPY["outsideBack"], who=who, back=format_money(back), method=PAY_METHOD_LABELS[method])
        if back <= 0:
            return fill(CANCEL_MONEY_COPY["cardKeptOnly"], kept=format_money(price))
        return fill(CANCEL_MONEY_COPY["outsideKept"], kept=format_money(price - back), who=who, back=format_money(back), method=PAY_METHOD_LABELS[method])
    if r["orderId"] and r["billDueCount"] > 0 and not late:
        drop = r["cancelBillDropCents"] if r["cancelBillDropCents"] is not None else price + (r["feeShareCents"] or 0)
        return fill(CANCEL_MONEY_COPY["offBill"], amount=format_money(drop), payer=who)
    fee = pct(price, r["ruleLateCancelFeePct"]) if late else 0
    if late and fee > 0:
        return fill(CANCEL_MONEY_COPY["paysLate"], who=who, amount=format_money(fee))
    if r["payMethod"] == "card":
        return CANCEL_MONEY_COPY["nothingPaid"]
    return CANCEL_MONEY_COPY["nothingOwed"]
