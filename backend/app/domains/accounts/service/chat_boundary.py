import hmac
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import settings

LENGTH = 22


def chat_boundary_of(auth_session_key: str) -> str:
    digest = hmac.new(settings.secret("LINK_SECRET").encode(), f"chat-session:v1:{auth_session_key}".encode(), sha256).digest()
    return urlsafe_b64encode(digest).decode()[:LENGTH]


def chat_boundary_matches(auth_session_key: str, given: str | None) -> bool:
    if not isinstance(given, str) or len(given) != LENGTH:
        return False
    return hmac.compare_digest(given.encode(), chat_boundary_of(auth_session_key).encode())
