import base64
import hashlib
import hmac

from app.core import settings


def _sign(registration_id: str) -> str:
    raw = hmac.new(settings.secret("LINK_SECRET").encode(), f"registration:{registration_id}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()[:32]


def registration_path(registration_id: str) -> str:
    return f"/r/{registration_id}?t={_sign(registration_id)}"


def registration_url(registration_id: str) -> str:
    return f"{settings.app_url()}{registration_path(registration_id)}"


def verify_registration_token(registration_id: str, token: str | None) -> bool:
    if not token:
        return False
    a = token.encode()
    b = _sign(registration_id).encode()
    return len(a) == len(b) and hmac.compare_digest(a, b)
