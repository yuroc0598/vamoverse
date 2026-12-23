from __future__ import annotations

import base64
import hashlib
import hmac
from typing import Any

from app.core import clock
from app.core import json as codec


def hash_body(body: str) -> str:
    return hashlib.sha256(body.encode("utf-8")).hexdigest()


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64url_sig(data: str) -> bytes:
    cleaned = "".join(ch for ch in data if ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
    try:
        return base64.urlsafe_b64decode(cleaned.encode("ascii") + b"=" * (-len(cleaned) % 4))
    except Exception:
        return b""


def sign_draft(secret: str, draft: dict[str, Any], ttl_seconds: int = 1800) -> str:
    claim = {
        "threadId": draft["threadId"],
        "userId": draft["userId"],
        "bodyHash": hash_body(draft["body"]),
        "exp": int(clock.now().timestamp()) + ttl_seconds,
    }
    payload = _b64url(codec.text(claim).encode("utf-8"))
    sig = _b64url(hmac.new(secret.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def verify_draft(secret: str, token: str, expected: dict[str, Any]) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return {"ok": False, "reason": "malformed"}
    payload, sig = parts
    want = hmac.new(secret.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
    got = _unb64url_sig(sig)
    if len(got) != len(want) or not hmac.compare_digest(got, want):
        return {"ok": False, "reason": "bad_signature"}
    try:
        claim = codec.loads(_unb64url_sig(payload).decode("utf-8"))
    except Exception:
        return {"ok": False, "reason": "malformed"}
    exp = claim.get("exp")
    if (
        not isinstance(claim, dict)
        or isinstance(exp, bool)
        or not isinstance(exp, (int, float))
        or not isinstance(claim.get("threadId"), str)
        or not isinstance(claim.get("userId"), str)
        or not isinstance(claim.get("bodyHash"), str)
    ):
        return {"ok": False, "reason": "malformed"}
    if exp <= int(clock.now().timestamp()):
        return {"ok": False, "reason": "expired"}
    if claim["threadId"] != expected["threadId"] or claim["userId"] != expected["userId"] or claim["bodyHash"] != hash_body(expected["body"]):
        return {"ok": False, "reason": "mismatch"}
    return {"ok": True, "claim": claim}
