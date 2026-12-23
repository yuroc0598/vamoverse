from __future__ import annotations

from typing import Literal

from app.shared.wording import PAY_METHOD_LABELS

PayMethod = Literal["card", "venmo", "zelle", "cash"]
CardTiming = Literal["at_booking", "after_session", "day_before"]
Collection = Literal["none", "card_now", "card_after", "direct"]
DirectMethod = Literal["venmo", "zelle", "cash"]
SentMethod = Literal["venmo", "zelle"]


def collection_of(*, pay_method: PayMethod | None, card_timing: CardTiming | None = None) -> Collection:
    if not pay_method:
        return "none"
    if pay_method != "card":
        return "direct"
    return "card_after" if card_timing in ("after_session", "day_before") else "card_now"


def direct_method_or_cash(value: str | None) -> DirectMethod:
    return value if value in ("venmo", "zelle", "cash") else "cash"


def method_or_none(value: str | None) -> PayMethod | None:
    if value == "card" or value == "venmo" or value == "zelle" or value == "cash":
        return value
    return None


def method_label(value: str) -> str:
    return PAY_METHOD_LABELS.get(value, value)
