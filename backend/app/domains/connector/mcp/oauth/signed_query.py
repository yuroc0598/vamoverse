from __future__ import annotations

import base64
import hashlib
import hmac
from urllib.parse import parse_qsl

from app.core import clock, settings

SIGNED_AT_PARAM = "ba_iat"
SIGNED_NAMES_PARAM = "ba_param"
EXPIRY_PARAM = "exp"
SIGNATURE_PARAM = "sig"
CLEARED_PARAM = "ba_pl"


def _encode(value: str) -> str:
    out: list[str] = []
    for char in value:
        if char == " ":
            out.append("+")
        elif char.isascii() and (char.isalnum() or char in "*-._"):
            out.append(char)
        else:
            for byte in char.encode("utf-8"):
                out.append(f"%{byte:02X}")
    return "".join(out)


def encode_component(value: str) -> str:
    return _encode(value)


def _canonical(pairs: list[tuple[str, str]]) -> str:
    ordered = sorted(pairs, key=lambda item: (item[0], item[1]))
    return "&".join(f"{_encode(key)}={_encode(value)}" for key, value in ordered)


def _signature(canonical: str) -> str:
    digest = hmac.new(settings.secret("AUTH_SECRET").encode(), canonical.encode(), hashlib.sha256).digest()
    return base64.b64encode(digest).decode("ascii")


def _set_param(pairs: list[tuple[str, str]], key: str, value: str) -> list[tuple[str, str]]:
    placed = False
    out: list[tuple[str, str]] = []
    for item_key, item_value in pairs:
        if item_key == key:
            if not placed:
                out.append((key, value))
                placed = True
        else:
            out.append((item_key, item_value))
    if not placed:
        out.append((key, value))
    return out


def sign_oauth_query(pairs: list[tuple[str, str]], now_ms: int | None = None) -> str:
    issued_ms = int(clock.now().timestamp() * 1000) if now_ms is None else now_ms
    kept = [(key, value) for key, value in pairs if key not in (SIGNATURE_PARAM, CLEARED_PARAM, SIGNED_NAMES_PARAM)]
    kept = _set_param(kept, EXPIRY_PARAM, str(issued_ms // 1000 + 600))
    kept = _set_param(kept, SIGNED_AT_PARAM, str(issued_ms))
    names = sorted({key for key, _ in kept} | {SIGNED_NAMES_PARAM})
    ordered = [*kept, *((SIGNED_NAMES_PARAM, name) for name in names)]
    signed = _canonical(ordered)
    tail = f"{_encode(SIGNATURE_PARAM)}={_encode(_signature(signed))}"
    return "&".join([*(f"{_encode(key)}={_encode(value)}" for key, value in ordered), tail])


def _normalize(value: str) -> str:
    return value.replace("+", "-").replace("/", "_").rstrip("=")


def verify_oauth_query(query: str) -> dict[str, list[str]] | None:
    pairs = parse_qsl(query, keep_blank_values=True)
    sigs = [value for key, value in pairs if key == SIGNATURE_PARAM]
    if len(sigs) != 1 or not sigs[0]:
        return None
    rest = [(key, value) for key, value in pairs if key != SIGNATURE_PARAM]
    if not hmac.compare_digest(_normalize(sigs[0].replace(" ", "+")), _normalize(_signature(_canonical(rest)))):
        return None
    try:
        exp = int(dict(rest).get(EXPIRY_PARAM, ""))
    except ValueError:
        return None
    if exp * 1000 < int(clock.now().timestamp() * 1000):
        return None
    grouped: dict[str, list[str]] = {}
    for key, value in rest:
        grouped.setdefault(key, []).append(value)
    return grouped
