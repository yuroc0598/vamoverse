import math

from app.core import settings
from app.core.fixture_guard import self_play_violations
from app.core.text import trim


def _guarded(name: str) -> None:
    if settings.is_production():
        return
    if self_play_violations(settings.environment()):
        raise RuntimeError(f"{name} requires the isolated self-play fixture environment.")


def fixture_otp_code() -> str | None:
    code = trim(settings.raw("VAMO_FIXTURE_OTP_CODE") or "")
    if not code or settings.is_production():
        return None
    _guarded("VAMO_FIXTURE_OTP_CODE")
    return code


def fixture_otp_ttl_ms() -> int | None:
    raw = trim(settings.raw("VAMO_FIXTURE_OTP_TTL_SECONDS") or "")
    if not raw or settings.is_production():
        return None
    _guarded("VAMO_FIXTURE_OTP_TTL_SECONDS")
    try:
        seconds = float(raw)
    except ValueError:
        seconds = float("nan")
    if not math.isfinite(seconds) or seconds <= 0:
        raise RuntimeError("VAMO_FIXTURE_OTP_TTL_SECONDS must be a positive number of seconds.")
    return int(seconds * 1000)
