from collections.abc import Mapping
from urllib.parse import urlsplit

from app.core.text import trim

LOOPBACK = {"127.0.0.1", "localhost", "::1"}
LIVE_KEYS = (
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "RESEND_API_KEY",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_FROM",
    "ANTHROPIC_API_KEY",
    "APNS_KEY_ID",
    "APNS_PRIVATE_KEY",
)
EGRESS_CONTRACT = "allowlisted-policy"
ENVIRONMENTS = {"development", "test"}


def self_play_violations(env: Mapping[str, str]) -> list[str]:
    out: list[str] = []
    if env.get("VAMO_FIXTURE_OPT_IN") != "self-play":
        out.append("VAMO_FIXTURE_OPT_IN=self-play is required")
    if env.get("NODE_ENV") == "production":
        out.append("NODE_ENV is production")
    elif env.get("NODE_ENV", "") not in ENVIRONMENTS:
        out.append("NODE_ENV must be development or test")
    host_port = None
    try:
        url = urlsplit(env.get("DATABASE_URL", ""))
        port = url.port
        if not url.scheme or not url.netloc:
            out.append("DATABASE_URL is missing or unreadable")
        elif url.scheme not in ("postgres", "postgresql"):
            out.append("DATABASE_URL is not a postgres URL")
        elif url.hostname not in LOOPBACK or not port:
            out.append("DATABASE_URL must be a loopback host with an explicit port")
        else:
            host_port = f"[{url.hostname}]:{port}" if ":" in (url.hostname or "") else f"{url.hostname}:{port}"
    except ValueError:
        out.append("DATABASE_URL is missing or unreadable")
    if host_port is None or env.get("VAMO_FIXTURE_DISPOSABLE_DB") != host_port:
        out.append("VAMO_FIXTURE_DISPOSABLE_DB must name the same loopback host:port as DATABASE_URL")
    if env.get("VAMO_FIXTURE_EGRESS") == "blocked":
        out.append("VAMO_FIXTURE_EGRESS=blocked is not a claim this fixture can make; the runner states allowlisted-policy")
    elif env.get("VAMO_FIXTURE_EGRESS") != EGRESS_CONTRACT:
        out.append(f"VAMO_FIXTURE_EGRESS={EGRESS_CONTRACT} is required")
    out += [f"{key} is set" for key in LIVE_KEYS if trim(env.get(key, ""))]
    if env.get("PUSH_MODE") != "off":
        out.append("PUSH_MODE=off is required")
    if env.get("LOG_SINK") != "off":
        out.append("LOG_SINK=off must be supplied")
    return out
