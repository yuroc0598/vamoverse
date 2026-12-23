from __future__ import annotations

from typing import TypedDict


class CardQuote(TypedDict):
    amountCents: int
    processingFeeCents: int
    totalCents: int


class FeeBooking(TypedDict):
    priceCents: int
    feeShareCents: int | None


def processing_fee_cents(price_cents: int) -> int:
    if price_cents <= 0:
        return 0
    return ((price_cents + 30) * 1000 + 970) // 971 - price_cents


def card_fee_now(amount_cents: int, booking: FeeBooking | None = None) -> int:
    if booking is not None and booking.get("feeShareCents") is not None and amount_cents == booking.get("priceCents"):
        share = booking.get("feeShareCents")
        assert share is not None
        return share
    return processing_fee_cents(amount_cents)


def card_quote(amount_cents: int) -> CardQuote:
    fee = processing_fee_cents(amount_cents)
    return {"amountCents": amount_cents, "processingFeeCents": fee, "totalCents": amount_cents + fee}


def processing_fee_sql(price_col: str) -> str:
    return "(CASE WHEN " + price_col + " > 0 THEN floor(((" + price_col + " + 30) * 1000 + 970) / 971)::int - " + price_col + " ELSE 0 END)"
