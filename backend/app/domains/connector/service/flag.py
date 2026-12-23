from typing import Any

from app.core import settings
from app.core.errors import fail
from app.core.fixture_caps import fixture_caps


def connector_enabled() -> bool:
    caps = fixture_caps()
    override = caps.get("connector") if caps else None
    if override is not None:
        return override
    return settings.env("VAMO_CONNECTOR") != "0"


def require_connector() -> None:
    if not connector_enabled():
        raise fail.forbidden("Connecting an AI agent is not on yet.", {"reason": "connector_off"})


def connector_off_response() -> dict[str, Any] | None:
    if connector_enabled():
        return None
    return {"error": "connector_off", "status": 404}
