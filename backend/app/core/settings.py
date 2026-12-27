import os
from collections.abc import Mapping
from contextvars import ContextVar
from typing import Literal
from urllib.parse import urlsplit

from app.core.text import trim

_override: ContextVar[Mapping[str, str | None] | None] = ContextVar("settings_override", default=None)

REQUIRED_IN_PRODUCTION = (
    "DATABASE_URL", "APP_URL", "AUTH_SECRET", "CRON_SECRET", "INTERNAL_SECRET", "LINK_SECRET", "MCP_DRAFT_SECRET", "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET", "STRIPE_PRO_PRICE_ID", "RESEND_API_KEY", "EMAIL_FROM", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM",
)  # fmt: skip


def override(values: Mapping[str, str | None] | None) -> None:
    _override.set(values)


def raw(name: str) -> str | None:
    values = _override.get()
    return values[name] if values is not None and name in values else os.environ.get(name)


def environment() -> dict[str, str]:
    merged: dict[str, str | None] = {**os.environ, **(_override.get() or {})}
    return {key: value for key, value in merged.items() if value is not None}


def env(name: str) -> str | None:
    return trim(raw(name) or "") or None


def is_production() -> bool:
    return raw("NODE_ENV") not in ("development", "test")


def is_local_dev_database() -> bool:
    if is_production():
        return False
    try:
        parts = urlsplit(raw("DATABASE_URL") or "")
    except ValueError:
        return False
    if (parts.hostname or "") not in ("127.0.0.1", "localhost", "::1"):
        return False
    try:
        port = parts.port or 5432
    except ValueError:
        return False
    return port == int(env("DEV_DB_PORT") or 5433)


def pool_size() -> int:
    if explicit := env("PG_POOL_MAX"):
        return int(explicit)
    if is_production():
        return 5
    url = urlsplit(env("DATABASE_URL") or "")
    if url.hostname in ("127.0.0.1", "localhost", "::1") and (url.port or 5432) == int(env("DEV_DB_PORT") or 5433):
        return 1
    return 5


def app_url() -> str:
    return (env("APP_URL") or env("NEXT_PUBLIC_APP_URL") or "http://localhost:3000").removesuffix("/")


def dev_tools_enabled() -> bool:
    return not is_production()


def dev_key() -> str | None:
    return env("VAMO_DEV_KEY")


def payments_mode() -> Literal["stripe", "dev"]:
    if env("STRIPE_SECRET_KEY"):
        return "stripe"
    if is_production():
        raise RuntimeError("Stripe is not configured")
    return "dev"


def dev_payments_enabled() -> bool:
    return not is_production() and not env("STRIPE_SECRET_KEY")


def email_mode() -> Literal["resend", "log"]:
    return "resend" if env("RESEND_API_KEY") else "log"


def sms_mode() -> Literal["twilio", "log", "off"]:
    if env("TWILIO_ACCOUNT_SID") and env("TWILIO_AUTH_TOKEN") and env("TWILIO_FROM"):
        return "twilio"
    return "off" if is_production() else "log"


def sms_daily_budget() -> int:
    try:
        value = float(env("SMS_DAILY_BUDGET") or "")
    except ValueError:
        value = 0
    return max(1, int(value) or 1000)


def dev_codes() -> bool:
    return not is_production() and sms_mode() != "twilio"


def adult_groups_enabled() -> bool:
    value = env("ADULT_GROUPS_ENABLED")
    return value is None or value.lower() in ("1", "true", "on")


def ai_enabled() -> bool:
    return bool(env("ANTHROPIC_API_KEY"))


def apple_team_id() -> str | None:
    return env("APPLE_TEAM_ID")


def apns_config() -> dict[str, str] | None:
    key_id, private_key, team_id = env("APNS_KEY_ID"), env("APNS_PRIVATE_KEY"), apple_team_id()
    if not (key_id and private_key and team_id):
        return None
    return {"keyId": key_id, "privateKey": private_key.replace("\\n", "\n"), "teamId": team_id, "topic": env("APNS_TOPIC") or "com.vamoverse.app"}


def push_mode() -> Literal["apns", "log", "off"]:
    forced = env("PUSH_MODE")
    if forced == "apns" or forced == "log" or forced == "off":
        return forced
    if apns_config():
        return "apns"
    return "off" if is_production() else "log"


def secret(name: Literal["AUTH_SECRET", "CRON_SECRET", "INTERNAL_SECRET", "LINK_SECRET", "MCP_DRAFT_SECRET"]) -> str:
    value = env(name)
    if value:
        return value
    if is_production():
        raise RuntimeError(f"{name} is required in production")
    return f"development-only-{name.lower()}"


def missing_production_config() -> list[str]:
    return [name for name in REQUIRED_IN_PRODUCTION if not env(name)] if is_production() else []
