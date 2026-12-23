import re
import sys
import traceback
from collections.abc import Callable, Mapping
from typing import Any, Literal

from app.core import clock, settings
from app.core import json as codec
from app.core.text import length

type LogLevel = Literal["debug", "info", "warn", "error"]

WEIGHT = {"debug": 10, "info": 20, "warn": 30, "error": 40}
SECRET_KEY = re.compile(r"(password|secret|token|authorization|api[-_]?key|signature|cookie|card|cvc|ssn)", re.IGNORECASE)
PERSONAL_KEY = re.compile(r"(email|phone|birth_?date|dob|display_?name|signature_?name|name|body|text|note|q|query)", re.IGNORECASE)
_listeners: dict[str, Callable[[str, str], None]] = {}


def _min_level() -> str:
    value = (settings.raw("LOG_LEVEL") or settings.raw("NEXT_PUBLIC_LOG_LEVEL") or "").lower()
    return value if value in WEIGHT else "info" if settings.is_production() else "debug"


def redact(value: Any, depth: int = 0) -> Any:
    if depth > 4:
        return "[Object]"
    if isinstance(value, str):
        return value.encode("utf-16-le", "surrogatepass")[:1000].decode("utf-16-le", "surrogatepass") + "…" if length(value) > 500 else value
    if isinstance(value, BaseException):
        return {"name": type(value).__name__, "message": str(value), "stack": "".join(traceback.format_exception(value))[-4000:]}
    if isinstance(value, Mapping):
        return {
            str(key): "[REDACTED]" if SECRET_KEY.search(str(key)) or PERSONAL_KEY.fullmatch(str(key)) else redact(item, depth + 1)
            for key, item in value.items()
        }
    if isinstance(value, list | tuple | set):
        return [redact(item, depth + 1) for item in value]
    return value


def on_logged(key: str, listener: Callable[[str, str], None]) -> None:
    _listeners[key] = listener


def _emit(level: LogLevel, event: str, context: Mapping[str, Any] | None) -> None:
    if level in ("warn", "error"):
        for listener in list(_listeners.values()):
            try:
                listener(level, event)
            except Exception:
                continue
    if WEIGHT[level] < WEIGHT[_min_level()]:
        return
    record: dict[str, Any] = {"level": level, "event": event, "ts": clock.iso(clock.now())}
    if context:
        record["context"] = redact(context)
    try:
        line = codec.text(record)
    except TypeError:
        line = codec.text({**record, "context": repr(record.get("context"))})
    print(line, file=sys.stderr if level in ("warn", "error") else sys.stdout, flush=True)


class logger:
    @staticmethod
    def debug(event: str, context: Mapping[str, Any] | None = None) -> None:
        _emit("debug", event, context)

    @staticmethod
    def info(event: str, context: Mapping[str, Any] | None = None) -> None:
        _emit("info", event, context)

    @staticmethod
    def warn(event: str, context: Mapping[str, Any] | None = None) -> None:
        _emit("warn", event, context)

    @staticmethod
    def error(event: str, context: Mapping[str, Any] | None = None) -> None:
        _emit("error", event, context)
