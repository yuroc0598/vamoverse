import math
from typing import Literal

from app.core import settings
from app.core.text import trim


def _in_tests() -> bool:
    return bool(settings.raw("VITEST")) or settings.raw("NODE_ENV") == "test"


def activity_sink() -> Literal["table", "file", "otlp", "off"]:
    value = settings.env("LOG_SINK")
    if value == "table" or value == "file" or value == "otlp" or value == "off":
        return value
    return "off" if _in_tests() or settings.is_production() else "table"


def activity_env() -> str:
    return settings.env("LOG_ENV") or settings.raw("NODE_ENV") or "production"


def activity_retention_days() -> int:
    try:
        days = math.floor(float(settings.env("LOG_RETENTION_DAYS") or ""))
    except (ValueError, OverflowError):
        days = 0
    return days if days > 0 else 30


def activity_flush_mode() -> Literal["batch", "per-request"]:
    return "per-request" if settings.env("LOG_FLUSH") == "per-request" else "batch"


def activity_file() -> str:
    return settings.env("LOG_FILE") or ".activity/activity.jsonl"


def activity_otlp() -> dict[str, object] | None:
    endpoint, salt = settings.env("LOG_ENDPOINT"), settings.env("LOG_ID_SALT")
    if not endpoint or not salt:
        return None
    pairs = [pair.partition("=") for pair in (settings.env("LOG_HEADERS") or "").split(",")]
    return {"endpoint": endpoint, "headers": {trim(key): trim(value) for key, found, value in pairs if found and key}, "salt": salt}
