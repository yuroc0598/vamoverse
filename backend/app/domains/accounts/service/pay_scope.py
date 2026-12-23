import hmac
import re
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import json as codec
from app.core import settings

PAY_SCOPE_SHAPE = re.compile(r"\A[A-Za-z0-9_-]{22}\Z")


def pay_scope_of(auth_session_key: str, user_id: str, booking_id: str) -> str:
    body = codec.text(["pay-card", 1, auth_session_key, user_id, booking_id])
    digest = hmac.new(settings.secret("LINK_SECRET").encode(), body.encode(), sha256).digest()
    marker = urlsafe_b64encode(digest[:16]).rstrip(b"=").decode()
    if not PAY_SCOPE_SHAPE.match(marker):
        raise RuntimeError("pay scope marker has an unexpected shape")
    return marker
