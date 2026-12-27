import math
import re
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Annotated

from pydantic import PlainSerializer, WithJsonSchema

from app.core import settings
from app.core.fixture_guard import self_play_violations
from app.core.numbers import round_half_up

UTC_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z", re.ASCII)
_pinned: ContextVar[datetime | None] = ContextVar("pinned_clock", default=None)


def pin(at: datetime | None) -> None:
    _pinned.set(at)


def to_ms(at: datetime) -> datetime:
    return at.astimezone(UTC).replace(microsecond=at.microsecond // 1000 * 1000)


def now() -> datetime:
    return _pinned.get() or to_ms(datetime.now(UTC))


def from_ms(ms: float) -> datetime:
    whole = math.trunc(ms)
    return datetime.fromtimestamp(whole // 1000, UTC).replace(microsecond=whole % 1000 * 1000)


def ms(at: datetime) -> int:
    return int(at.timestamp()) * 1000 + at.microsecond // 1000 if at.timestamp() >= 0 else round_half_up(at.timestamp() * 1000)


def iso(at: datetime) -> str:
    utc = at.astimezone(UTC)
    return f"{utc:%Y-%m-%dT%H:%M:%S}.{utc.microsecond // 1000:03d}Z"


AS_INSTANT = WithJsonSchema({"type": "string", "format": "date-time"})
Instant = Annotated[datetime, PlainSerializer(iso, when_used="json"), AS_INSTANT]
IsoInstant = Annotated[str, AS_INSTANT]


def fixture_business_now() -> datetime | None:
    value = settings.raw("VAMO_FIXTURE_BUSINESS_NOW")
    if value is None or settings.is_production():
        return None
    if self_play_violations(settings.environment()):
        raise RuntimeError("Business clock requires the isolated self-play fixture environment.")
    message = "VAMO_FIXTURE_BUSINESS_NOW must be an exact UTC ISO instant."
    if not UTC_INSTANT.fullmatch(value):
        raise RuntimeError(message)
    try:
        return datetime.fromisoformat(value)
    except ValueError as error:
        raise RuntimeError(message) from error


def business_now() -> datetime:
    return fixture_business_now() or now()


def past_cutoff(now_ms: int, cutoff_ms: int) -> bool:
    return now_ms > cutoff_ms
