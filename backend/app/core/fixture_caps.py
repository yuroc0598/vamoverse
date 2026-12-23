from app.core import settings
from app.core.fixture_guard import self_play_violations
from app.core.text import trim

KEYS = ("connector", "eventDetails", "reportV3")


def fixture_caps() -> dict[str, bool] | None:
    raw = settings.env("VAMO_FIXTURE_CAPS_OVERRIDE")
    if not raw or settings.is_production():
        return None
    if self_play_violations(settings.environment()):
        raise RuntimeError("VAMO_FIXTURE_CAPS_OVERRIDE requires the isolated self-play fixture environment.")
    out: dict[str, bool] = {}
    for part in raw.split(","):
        key, _, value = (trim(piece) for piece in part.partition("="))
        if key not in KEYS or value not in ("0", "1"):
            raise RuntimeError('VAMO_FIXTURE_CAPS_OVERRIDE must be "connector=0|1,eventDetails=0|1,reportV3=0|1".')
        out[key] = value == "1"
    return out
