import hmac
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import settings

LENGTH = 22

GUEST_FIND_BOUNDARY = "guest"


def find_boundary_of(auth_session_key: str) -> str:
    digest = hmac.new(settings.secret("LINK_SECRET").encode(), f"find-session:v1:{auth_session_key}".encode(), sha256).digest()
    return urlsafe_b64encode(digest).decode()[:LENGTH]
