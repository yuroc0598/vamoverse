from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import settings

if TYPE_CHECKING:
    import stripe


def required(name: str) -> str:
    value = settings.env(name)
    if not value:
        raise RuntimeError(f"{name} is not configured")
    return value


def read_metadata(obj: stripe.StripeObject) -> dict[str, str]:
    found = getattr(obj, "metadata", None)
    if found is None:
        return {}
    if isinstance(found, dict):
        return found
    to_dict = getattr(found, "to_dict", None)
    if callable(to_dict):
        plain = to_dict()
        return plain if isinstance(plain, dict) else {}
    return {}


def card_error_intent(error: stripe.CardError) -> str | None:
    found = getattr(error, "payment_intent", None)
    intent_id = getattr(found, "id", None) if found is not None and not isinstance(found, str) else None
    return intent_id if isinstance(intent_id, str) else None
