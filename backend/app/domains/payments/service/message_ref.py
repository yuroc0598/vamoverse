from __future__ import annotations

import base64
import hmac
import re
from typing import TYPE_CHECKING

from app.core import clock
from app.core import json as codec
from app.core.settings import secret

if TYPE_CHECKING:
    from app.domains.payments.types import MessageRefCheck, MessageRefClaim

MESSAGE_REF_TTL_MS = 20 * 60_000

_MONTH = re.compile(r"\A\d{4}-(0[1-9]|1[0-2])\Z", re.ASCII)


def _sign(body: str) -> str:
    mac = hmac.new(secret("AUTH_SECRET").encode(), f"money-message-ref:v1:{body}".encode(), "sha256")
    return base64.urlsafe_b64encode(mac.digest()).rstrip(b"=").decode()


def issue_message_ref(claim: MessageRefClaim, now: int | None = None) -> str:
    at = now if now is not None else clock.ms(clock.now())
    body = (
        base64.urlsafe_b64encode(
            codec.text({"v": 1, "u": claim["viewer"], "r": claim["rowId"], "b": claim["before"], "z": claim["timezone"], "e": at + MESSAGE_REF_TTL_MS}).encode()
        )
        .rstrip(b"=")
        .decode()
    )
    return f"{body}.{_sign(body)}"


def check_message_ref(ref: str, viewer: str, now: int | None = None) -> MessageRefCheck:
    parts = ref.split(".")
    if len(parts) != 2:
        return {"kind": "invalid"}
    body, mac = parts
    if not body or not mac:
        return {"kind": "invalid"}
    try:
        if not hmac.compare_digest(_sign(body), mac):
            return {"kind": "invalid"}
    except TypeError:
        return {"kind": "invalid"}
    pad = "=" * (-len(body) % 4)
    try:
        parsed = codec.loads(base64.urlsafe_b64decode(body + pad).decode("utf8"))
    except Exception:
        return {"kind": "invalid"}
    if (
        not isinstance(parsed, dict)
        or parsed.get("v") != 1
        or not isinstance(parsed.get("u"), str)
        or not isinstance(parsed.get("r"), str)
        or not isinstance(parsed.get("z"), str)
        or not isinstance(parsed.get("e"), int)
        or isinstance(parsed.get("e"), bool)
        or not (parsed.get("b") is None or (isinstance(parsed.get("b"), str) and _MONTH.fullmatch(parsed["b"]) is not None))
    ):
        return {"kind": "invalid"}
    if parsed["u"] != viewer:
        return {"kind": "invalid"}
    at = now if now is not None else clock.ms(clock.now())
    if parsed["e"] <= at:
        return {"kind": "expired"}
    return {"kind": "ok", "claim": {"viewer": parsed["u"], "rowId": parsed["r"], "before": parsed["b"], "timezone": parsed["z"]}}
