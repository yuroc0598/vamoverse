import base64
import hashlib
import hmac

from app.core import clock, settings
from app.core.json import loads
from app.core.json import text as json_text
from app.domains.availability.types import SlotClaims, SlotOffer

TTL_MS = 10 * 60_000


def _key() -> bytes:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), b"vamo:availability-slot:v1", hashlib.sha256).digest()


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def court_tag(court_id: str) -> str:
    return _b64url(hmac.new(_key(), f"court:{court_id}".encode(), hashlib.sha256).digest())[:22]


def _sign(payload: str) -> str:
    return _b64url(hmac.new(_key(), payload.encode(), hashlib.sha256).digest())


def sign_slot(claims: SlotOffer, now: int | None = None) -> str:
    at = clock.ms(clock.now()) if now is None else now
    payload = _b64url(json_text({**claims, "x": at + TTL_MS}).encode())
    return f"{payload}.{_sign(payload)}"


def read_slot(token: str, now: int | None = None) -> SlotClaims | None:
    at = clock.ms(clock.now()) if now is None else now
    parts = token.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return None
    payload, given = parts
    expected = _sign(payload)
    if len(expected) != len(given) or not hmac.compare_digest(expected.encode(), given.encode()):
        return None
    try:
        claims = loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except Exception:
        return None
    if (
        not isinstance(claims, dict)
        or not isinstance(claims.get("p"), str)
        or not isinstance(claims.get("s"), str)
        or not isinstance(claims.get("e"), str)
        or not isinstance(claims.get("m"), (int, float))
        or isinstance(claims.get("m"), bool)
        or not isinstance(claims.get("$"), (int, float))
        or isinstance(claims.get("$"), bool)
        or not isinstance(claims.get("x"), (int, float))
        or isinstance(claims.get("x"), bool)
    ):
        return None
    if claims.get("r") != "private" and claims.get("r") != "hitting":
        return None
    if claims["x"] <= at:
        return None
    return SlotClaims(p=claims["p"], r=claims["r"], s=claims["s"], e=claims["e"], c=claims.get("c"), **{"$": claims["$"], "m": claims["m"], "x": claims["x"]})
