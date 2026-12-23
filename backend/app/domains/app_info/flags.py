from app.core import settings
from app.core.errors import fail
from app.core.fixture_caps import fixture_caps


def event_details_enabled() -> bool:
    override = (fixture_caps() or {}).get("eventDetails")
    if override is not None:
        return override
    return settings.raw("VAMO_EVENT_DETAILS") != "0"


def report_v3_enabled() -> bool:
    override = (fixture_caps() or {}).get("reportV3")
    if override is not None:
        return override
    return settings.raw("VAMO_REPORT_V3") != "0"


def privacy_enabled() -> bool:
    return settings.raw("VAMO_PRIVACY") != "0"


def require_privacy() -> None:
    if not privacy_enabled():
        raise fail.forbidden("Privacy switches are not on yet.", {"reason": "privacy_off"})
