from hashlib import sha256

from app.core import json as codec


def order_payment_snapshot(order_id: str, amount_cents: int, ids: list[str]) -> str:
    return sha256(codec.text([order_id, amount_cents, sorted(ids)]).encode()).hexdigest()
