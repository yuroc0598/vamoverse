from __future__ import annotations

from typing import TYPE_CHECKING

from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import CancelBack


def cancelled_refund_body(
    *,
    late: bool,
    coach_name: str,
    back: CancelBack,
    prepaid: bool = False,
    prepaid_back: bool = False,
) -> str | None:
    if prepaid:
        if late:
            return "The prepaid lesson was used."
        if prepaid_back and back["prepaidLeft"] is not None:
            return f"1 prepaid lesson is back · {back['prepaidLeft']} left."
    card_paid = back["paidPrice"] + back["paidFee"]
    card_back = back["backPrice"] + back["backFee"]
    if card_paid + card_back > 0:
        kept = back["paidPrice"] - back["backPrice"]
        fee_kept = back["paidFee"] - back["backFee"]
        fee = kept if late and kept > 0 else 0
        if back["backPrice"] > 0:
            parts = []
            if fee > 0:
                parts.append(f"Late fee {format_money(fee)}.")
            line = f"{format_money(card_back)} went back to your card"
            if back["backFee"] > 0:
                line += f" ({format_money(back['backPrice'])} + {format_money(back['backFee'])} card fee)"
            parts.append(line + ".")
            if fee > 0 and fee_kept > 0:
                parts.append(f"The {format_money(fee_kept)} card fee isn’t given back.")
            return " ".join(parts)
        if fee > 0:
            return f"Late fee {format_money(fee)}. Nothing comes back."
        return None
    if back["directBack"] > 0 or back["directPaid"] > 0:
        kept = back["directPaid"] - back["directBack"]
        fee = kept if late and kept > 0 else 0
        if back["directBack"] > 0:
            who = first_name(coach_name) or coach_name
            method = back["directMethod"]
            by = f" by {PAY_METHOD_LABELS[method]}" if method in ("venmo", "zelle") else (" in cash" if method == "cash" else "")
            parts = []
            if fee > 0:
                parts.append(f"Late fee {format_money(fee)}.")
            parts.append(f"{who} sends {format_money(back['directBack'])} back{by}.")
            return " ".join(parts)
        if fee > 0:
            return f"Late fee {format_money(fee)}. Nothing comes back."
    return None
