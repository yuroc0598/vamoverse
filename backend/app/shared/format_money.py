from __future__ import annotations

from app.shared.wording import PAY_METHOD_LABELS, PAY_METHODS


def format_money(cents: int) -> str:
    sign = "-" if cents < 0 else ""
    total = abs(cents)
    dollars, remainder = divmod(total, 100)
    grouped = format(dollars, ",d")
    if remainder:
        return sign + "$" + grouped + "." + str(remainder).rjust(2, "0")
    return sign + "$" + grouped


def price_label(price_cents: int, methods: list[str]) -> str:
    if price_cents <= 0 or not methods:
        return "Free"
    labels = [PAY_METHOD_LABELS[m] for m in PAY_METHODS if m in methods]
    return format_money(price_cents) + " · " + ", ".join(labels)


def card_with_fee(cents: int, fee: int) -> str:
    if fee:
        return format_money(cents + fee) + " (" + format_money(cents) + " + " + format_money(fee) + " card fee)"
    return format_money(cents)
