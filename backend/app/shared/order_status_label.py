from __future__ import annotations

from typing import Literal, TypedDict

from app.core.text import trim


class OrderStatusLike(TypedDict):
    side: Literal["pay", "receive"]
    state: Literal["due", "sent", "failed"]
    held: bool
    label: str


def open_claim_label(status: OrderStatusLike | None) -> str | None:
    if not status or status["side"] != "pay" or status["state"] != "sent" or status["held"]:
        return None
    return status["label"] if trim(status["label"]) else None
