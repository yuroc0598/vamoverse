from __future__ import annotations

import math
import re
from typing import TypedDict

from app.core.numbers import to_text
from app.core.text import length
from app.shared.app_routes import match_app_route

PropValue = str | int | float | bool | list[str | int | float | bool]
Props = dict[str, PropValue]

_ID = re.compile(r"^[a-z]{3}_[A-Za-z0-9]{1,40}$")
_WORD = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_DIGITS = re.compile(r"^\+?[0-9]{4,}$")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,40}(\.[A-Za-z0-9_-]{1,40}){0,3}$")
_SCREEN = re.compile(r"^[A-Za-z][A-Za-z0-9]{0,40}$")
_KEY = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,40}$")
_BLOCKED_KEYS = re.compile(
    r"^(token|code|slug|phone|email|name|displayName|username|note|body|text|message|reason|q|query|image|data|password|"
    r"currentPassword|birthDate|contacts|address|title|description|confirm)$",
    re.IGNORECASE,
)
_MAX_BYTES = 1024
_MAX_ITEMS = 20
_CLIENT_NUMBER_LIMIT = 99999


class ScreenOf(TypedDict):
    screen: str
    props: Props


def is_uuid(value: object) -> bool:
    return isinstance(value, str) and _UUID.match(value) is not None


def is_event_name(value: object) -> bool:
    return isinstance(value, str) and len(value) <= 80 and _NAME.match(value) is not None


def is_screen_name(value: object) -> bool:
    return isinstance(value, str) and _SCREEN.match(value) is not None


def is_id(value: object) -> bool:
    return isinstance(value, str) and _ID.match(value) is not None


def _clean_scalar(value: object, client: bool) -> str | int | float | bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        if client and abs(value) > _CLIENT_NUMBER_LIMIT:
            return None
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        if client:
            return int(value) if value.is_integer() and abs(value) <= _CLIENT_NUMBER_LIMIT else None
        return value
    if isinstance(value, str) and _WORD.match(value) and not _DIGITS.match(value):
        return value
    return None


def _json_value_size(clean: PropValue) -> int:
    if isinstance(clean, str):
        return length(clean) + 2
    if isinstance(clean, bool):
        return 4 if clean else 5
    if isinstance(clean, float):
        return len(to_text(clean))
    if isinstance(clean, list):
        return sum(_json_value_size(item) for item in clean) + max(len(clean) - 1, 0) + 2
    return len(str(clean))


def _json_size(key: str, clean: PropValue) -> int:
    return length(key) + 2 + _json_value_size(clean) + 2


def clean_props(raw: object, *, client: bool = False, trusted_keys: bool = False) -> Props:
    trusted = bool(trusted_keys)
    out: Props = {}
    if not isinstance(raw, dict):
        return out
    used = 2
    for key, value in raw.items():
        if not isinstance(key, str) or not _KEY.match(key) or (not trusted and _BLOCKED_KEYS.match(key)):
            continue
        clean: PropValue | None
        if isinstance(value, list):
            items = [_clean_scalar(v, client) for v in value[:_MAX_ITEMS]]
            kept = [v for v in items if v is not None]
            clean = kept or None
        else:
            clean = _clean_scalar(value, client)
        if clean is None:
            continue
        size = _json_size(key, clean)
        if used + size > _MAX_BYTES:
            break
        used += size
        out[key] = clean
    return out


def screen_of(path: str) -> ScreenOf:
    match = match_app_route(path)
    screen = match["route"].get("screen") if match is not None else None
    if match is None or not is_screen_name(screen):
        return {"screen": "other", "props": {}}
    props: Props = {}
    for key, value in match["params"].items():
        if _KEY.match(key) and not _BLOCKED_KEYS.match(key) and is_id(value):
            props[key] = value
    assert isinstance(screen, str)
    return {"screen": screen, "props": props}
