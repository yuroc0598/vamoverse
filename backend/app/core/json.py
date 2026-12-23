import json
import math
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from pydantic import BaseModel

from app.core import clock
from app.core.unset import UNSET


def plain(value: Any) -> Any:
    if value is None or value is True or value is False or isinstance(value, str | int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return int(value) if value.is_integer() else value
    if isinstance(value, datetime):
        return clock.iso(value)
    if isinstance(value, Mapping):
        return {str(key): plain(item) for key, item in value.items() if item is not UNSET}
    if isinstance(value, list | tuple):
        return [None if item is UNSET else plain(item) for item in value]
    if isinstance(value, BaseModel):
        return plain(value.model_dump(by_alias=True, exclude_unset=True))
    raise TypeError(f"{type(value).__name__} is not JSON")


def text(value: Any) -> str:
    return json.dumps(plain(value), ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def dumps(value: Any) -> bytes:
    return text(value).encode("utf-8", "replace")


def _no_constant(name: str) -> None:
    raise ValueError(name)


def loads(body: bytes | str) -> Any:
    return json.loads(body, parse_constant=_no_constant)
