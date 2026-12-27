from __future__ import annotations

from typing import TYPE_CHECKING

from app.shared.format import format_money

if TYPE_CHECKING:
    from app.domains.events.types import TakeoffDayResult

_HOW = {"venmo": " by Venmo", "zelle": " by Zelle", "cash": " in cash"}


def _clause(way: str, method: str | None, price: int, fee: int) -> str:
    total = format_money(price + fee)
    if way == "card":
        return f"{total} goes back to the card ({format_money(price)} + {format_money(fee)} card fee)." if fee else f"{total} goes back to the card."
    if way == "coach_sends":
        return f"You send {total} back{_HOW.get(method or '', '')}."
    if way == "if_arrived":
        return f"Reported {format_money(price)}. If it arrived, you send {total} back."
    if way == "off_bill":
        return f"{total} comes off the open bill."
    if way == "not_charged":
        return "The card isn't charged."
    return "Hadn't paid. Nothing goes back."


def takeoff_money_text(results: list[TakeoffDayResult]) -> str:
    sums: dict[tuple[str, str | None], tuple[int, int]] = {}
    for result in results:
        for line in result["back"]["lines"]:
            price, fee = sums.get((line["way"], line["method"]), (0, 0))
            sums[line["way"], line["method"]] = (price + line["priceCents"], fee + line["cardFeeCents"])
    return " ".join(_clause(way, method, price, fee) for (way, method), (price, fee) in sums.items())
