from __future__ import annotations

import hmac
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import settings


def _sign(booking_id: str) -> str:
    digest = hmac.new(settings.secret("LINK_SECRET").encode(), f"booking:{booking_id}".encode(), sha256).digest()
    return urlsafe_b64encode(digest).decode().rstrip("=")[:32]


def booking_token(booking_id: str) -> str:
    return _sign(booking_id)


def booking_path(booking_id: str) -> str:
    return f"/b/{booking_id}?t={_sign(booking_id)}"


def booking_url(booking_id: str) -> str:
    return f"{settings.app_url()}{booking_path(booking_id)}"


def verify_booking_token(booking_id: str, token: str | None) -> bool:
    if not token:
        return False
    expected = _sign(booking_id).encode()
    return hmac.compare_digest(token.encode(), expected)
