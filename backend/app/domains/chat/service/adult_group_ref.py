import base64
import hashlib
import hmac
import re
from typing import Any

from app.core import settings

REF_LENGTH = 22

MEMBER_REF_FORMAT: Any = re.compile(r"\A[A-Za-z0-9_-]{22}\Z", re.ASCII)


def member_ref(conversation_id: str, viewer_user_id: str, member_user_id: str) -> str:
    digest = hmac.new(
        settings.secret("LINK_SECRET").encode(),
        f"adult-group-member:v1:{conversation_id}:{viewer_user_id}:{member_user_id}".encode(),
        hashlib.sha256,
    ).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")[:REF_LENGTH]
