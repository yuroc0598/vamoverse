from __future__ import annotations


def format_money(cents: int) -> str:
    sign = "-" if cents < 0 else ""
    total = abs(cents)
    dollars, remainder = divmod(total, 100)
    grouped = format(dollars, ",d")
    if remainder:
        return sign + "$" + grouped + "." + str(remainder).rjust(2, "0")
    return sign + "$" + grouped


def card_with_fee(cents: int, fee: int) -> str:
    if fee:
        return format_money(cents + fee) + " (" + format_money(cents) + " + " + format_money(fee) + " card fee)"
    return format_money(cents)
