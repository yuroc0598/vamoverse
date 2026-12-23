import hmac
from base64 import urlsafe_b64encode
from hashlib import sha256

from app.core import json as codec
from app.core import settings


def calendar_scope_marker(auth_session_key: str, user_id: str, managed: list[dict[str, str]]) -> str:
    scope = sorted(((item["key"], item["label"]) for item in managed), key=lambda pair: pair[0])
    body = codec.text(["calendar-scope", 1, auth_session_key, user_id, [list(pair) for pair in scope]])
    digest = hmac.new(settings.secret("LINK_SECRET").encode(), body.encode(), sha256).digest()
    return urlsafe_b64encode(digest[:16]).rstrip(b"=").decode()
