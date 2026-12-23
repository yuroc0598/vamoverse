from __future__ import annotations

import base64
from typing import TYPE_CHECKING, Any, Literal

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

from app.core import clock, settings
from app.core import json as codec

if TYPE_CHECKING:
    from app.domains.notifications.types import ApnsPush, ApnsResult

GONE_REASONS = frozenset({"BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"})
TOKEN_TTL_MS = 50 * 60_000

_cached: dict[str, Any] | None = None
_client: httpx.AsyncClient | None = None


def _sessions() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(http1=False, http2=True), timeout=10.0)
    return _client


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def apns_origin(environment: Literal["sandbox", "production"]) -> str:
    return settings.env("APNS_ORIGIN") or ("https://api.push.apple.com" if environment == "production" else "https://api.sandbox.push.apple.com")


def _provider_token(now_ms: int | None = None) -> str:
    global _cached
    config = settings.apns_config()
    if not config:
        raise RuntimeError("APNs is not configured")
    at = clock.ms(clock.now()) if now_ms is None else now_ms
    if _cached is not None and _cached["keyId"] == config["keyId"] and at - _cached["issuedAt"] < TOKEN_TTL_MS:
        return _cached["jwt"]
    header = _b64url(codec.text({"alg": "ES256", "kid": config["keyId"]}).encode())
    claims = _b64url(codec.text({"iss": config["teamId"], "iat": at // 1000}).encode())
    key = serialization.load_pem_private_key(config["privateKey"].encode(), password=None)
    assert isinstance(key, ec.EllipticCurvePrivateKey)
    der = key.sign(f"{header}.{claims}".encode(), ec.ECDSA(hashes.SHA256()))
    r, s = utils.decode_dss_signature(der)
    raw = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    jwt = f"{header}.{claims}.{_b64url(raw)}"
    _cached = {"jwt": jwt, "issuedAt": at, "keyId": config["keyId"]}
    return jwt


def reset_provider_token() -> None:
    global _cached
    _cached = None


def _apns_payload(push: ApnsPush) -> str:
    return codec.text({"aps": {"alert": {"title": push["title"], "body": push["body"]}, "badge": push["badge"], "sound": "default"}, "link": push["link"]})


async def send_to_apns(push: ApnsPush) -> ApnsResult:
    config = settings.apns_config()
    if not config:
        raise RuntimeError("APNs is not configured")
    response = await _sessions().post(
        f"{apns_origin(push['environment'])}/3/device/{push['token']}",
        headers={
            "authorization": f"bearer {_provider_token()}",
            "apns-topic": config["topic"],
            "apns-push-type": "alert",
            "apns-priority": "10",
            "content-type": "application/json",
        },
        content=_apns_payload(push).encode(),
    )
    status = response.status_code
    if status == 200:
        return "sent"
    try:
        body = response.json()
    except ValueError:
        body = None
    reason = body.get("reason") if isinstance(body, dict) else None
    reason = reason if isinstance(reason, str) else ""
    if status == 410 or (status == 400 and reason in GONE_REASONS):
        return "gone"
    if status == 403 and reason == "ExpiredProviderToken":
        reset_provider_token()
    raise RuntimeError(f"APNs {status}{f' {reason}' if reason else ''}")


async def close_apns_sessions() -> None:
    global _client
    client, _client = _client, None
    if client is not None:
        await client.aclose()
