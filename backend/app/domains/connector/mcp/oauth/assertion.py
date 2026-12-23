from __future__ import annotations

import base64
import hashlib
import http.client
import json
import re
import ssl
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.oauth import hosts as oauth_hosts
from app.domains.connector.mcp.oauth.instance import OAuthError, invalid_client
from app.domains.connector.mcp.oauth.register_validate import supported_jwt_alg, supported_public_jwk
from app.domains.connector.mcp.repo import oauth as repo

ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
ASSERTION_ALGORITHMS = ("RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA")
ASSERTION_MAX_LIFETIME = 300
JWKS_FETCH_TIMEOUT = 5.0
JWKS_MAX_BYTES = 65536
_JSON_MEDIA_TYPE = re.compile(r"^application/(?:[-\w.]+\+)?json\s*(?:;|$)", re.IGNORECASE)
_CLIENT_ID_PATTERN = re.compile(r"^[\x20-\x7E]+$")
_PRIVATE_MEMBERS = ("d", "p", "q", "dp", "dq", "qi", "oth", "priv")


def _fail(description: str) -> OAuthError:
    return OAuthError("invalid_client", description, 400)


def _fail_sig(description: str) -> OAuthError:
    return invalid_client(description, basic=True)


def _b64_json(part: str) -> Any:
    padded = part + "=" * (-len(part) % 4)
    return json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))


def validate_public_jwks(value: Any) -> dict[str, Any] | None:
    keys = value.get("keys") if isinstance(value, dict) else None
    if not isinstance(keys, list) or not keys:
        return None
    for key in keys:
        if not isinstance(key, dict):
            return None
        if key.get("kty") == "oct" or "k" in key or any(name in key for name in _PRIVATE_MEMBERS):
            return None
        if not supported_public_jwk(key):
            return None
        if not supported_jwt_alg(key):
            return None
    return {"keys": keys}


def _origin_of(uri: str) -> str | None:
    try:
        parts = urlsplit(uri)
    except ValueError:
        return None
    if not parts.scheme or not parts.hostname:
        return None
    host = parts.hostname.lower()
    try:
        port: int | None = parts.port
    except ValueError:
        return None
    default = (parts.scheme.lower() == "https" and port == 443) or (parts.scheme.lower() == "http" and port == 80)
    suffix = "" if port is None or default else f":{port}"
    return f"{parts.scheme.lower()}://{host}{suffix}"


def _check_jwks_uri(jwks_uri: str, client_id: str) -> None:
    try:
        parts = urlsplit(jwks_uri)
    except ValueError:
        raise _fail("jwks_uri must use HTTPS") from None
    if parts.scheme.lower() != "https":
        raise _fail("jwks_uri must use HTTPS")
    if parts.username or parts.password:
        raise _fail("jwks_uri must not contain credentials")
    if "#" in jwks_uri:
        raise _fail("jwks_uri must not include a fragment component")
    if not oauth_hosts.is_public_routable_host(parts.hostname or ""):
        raise _fail("jwks_uri must not point to a private or reserved address")
    try:
        client_origin: str | None = None
        client_parts = urlsplit(client_id)
        if client_parts.scheme.lower() in ("https", "http") and client_parts.hostname:
            client_origin = _origin_of(client_id)
    except ValueError:
        client_origin = None
    if client_origin and _origin_of(jwks_uri) == client_origin:
        return
    if _origin_of(jwks_uri) == oauth_hosts.app_origin():
        return
    raise _fail("client jwks_uri is not trusted")


def _fetch_jwks(jwks_uri: str) -> dict[str, Any]:
    try:
        parts = urlsplit(jwks_uri)
        port = parts.port or 443
        connection = http.client.HTTPSConnection(parts.hostname or "", port, timeout=JWKS_FETCH_TIMEOUT, context=ssl.create_default_context())
        path = parts.path or "/"
        if parts.query:
            path += f"?{parts.query}"
        connection.request("GET", path, headers={"accept": "application/json"})
        response = connection.getresponse()
        status = response.status
        content_type = response.getheader("content-type")
        length = response.getheader("content-length")
        if length is not None and length.isdigit() and int(length) > JWKS_MAX_BYTES:
            raise ValueError("too large")
        body = response.read(JWKS_MAX_BYTES + 1)
        connection.close()
        if status != 200:
            raise ValueError(f"status {status}")
        if not content_type or not _JSON_MEDIA_TYPE.match(content_type):
            raise ValueError("media type")
        if len(body) > JWKS_MAX_BYTES:
            raise ValueError("too large")
        parsed = json.loads(body.decode("utf-8"))
    except Exception:
        raise _fail("failed to fetch client JWKS") from None
    jwks = validate_public_jwks(parsed)
    if jwks is None:
        raise _fail("failed to fetch client JWKS")
    return jwks


def _client_jwks(client: dict[str, Any]) -> dict[str, Any]:
    if client.get("jwks"):
        parsed = json.loads(client["jwks"])
        return parsed if isinstance(parsed, dict) else {"keys": []}
    if not client.get("jwksUri"):
        raise _fail("client has no JWKS configured")
    _check_jwks_uri(client["jwksUri"], client["clientId"])
    return _fetch_jwks(client["jwksUri"])


def _key_candidates(jwks: dict[str, Any], kid: Any) -> list[dict[str, Any]]:
    keys = jwks.get("keys") if isinstance(jwks, dict) else None
    if not isinstance(keys, list):
        return []
    items = [item for item in keys if isinstance(item, dict)]
    if isinstance(kid, str) and kid:
        return [item for item in items if item.get("kid") == kid]
    return items


def _verify_signature(token: str, header_alg: str, candidates: list[dict[str, Any]], token_url: str, issuer: str, client_id: str) -> dict[str, Any]:
    import jwt

    now = int(clock.now().timestamp())
    accepted = list(dict.fromkeys([token_url, issuer]))
    for candidate in candidates:
        try:
            key = jwt.PyJWK(candidate).key
            result = jwt.api_jws.PyJWS().decode_complete(token, key=key, algorithms=[header_alg], options={"verify_signature": True})
        except Exception:
            continue
        try:
            payload = json.loads(result["payload"].decode("utf-8"))
        except ValueError:
            raise _fail_sig("client assertion signature verification failed") from None
        if not isinstance(payload, dict):
            raise _fail_sig("client assertion signature verification failed")
        audience = payload.get("aud")
        audience_list = audience if isinstance(audience, list) else [audience]
        if not any(isinstance(item, str) and item in accepted for item in audience_list):
            raise _fail_sig("client assertion signature verification failed")
        if payload.get("iss") != client_id or payload.get("sub") != client_id:
            raise _fail_sig("client assertion signature verification failed")
        exp = payload.get("exp")
        if isinstance(exp, (int, float)) and not isinstance(exp, bool) and exp <= now:
            raise _fail_sig("client assertion signature verification failed")
        nbf = payload.get("nbf")
        if isinstance(nbf, (int, float)) and not isinstance(nbf, bool) and nbf > now:
            raise _fail_sig("client assertion signature verification failed")
        return payload
    raise _fail_sig("client assertion signature verification failed")


async def _consume_assertion(db: Db, client_id: str, payload: dict[str, Any], expected_audience: Any) -> None:
    audience = payload.get("aud")
    audience_list = audience if isinstance(audience, list) else [audience]
    if expected_audience not in audience_list:
        raise _fail("client assertion aud does not match the endpoint")
    now = int(clock.now().timestamp())
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or isinstance(exp, bool):
        raise _fail("client assertion must include exp claim")
    if exp <= now:
        raise _fail("client assertion has expired")
    if exp - now > ASSERTION_MAX_LIFETIME:
        raise _fail(f"client assertion exp is too far in the future (max {ASSERTION_MAX_LIFETIME}s)")
    iat = payload.get("iat")
    if isinstance(iat, (int, float)) and not isinstance(iat, bool) and now - iat > ASSERTION_MAX_LIFETIME:
        raise _fail(f"client assertion iat is too far in the past (max {ASSERTION_MAX_LIFETIME}s)")
    jti = payload.get("jti")
    if not isinstance(jti, str) or not jti:
        raise _fail("client assertion must include jti claim")
    digest = hashlib.sha256(f"private_key_jwt:{client_id}:{jti}".encode()).digest()[:24]
    jti_id = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    expires_at = datetime.fromtimestamp(float(exp), tz=UTC)
    try:
        await db.query(repo.ASSERTION_INSERT, [jti_id, expires_at])
    except Exception:
        seen = await maybe_one(db, repo.ASSERTION_GET, [jti_id])
        if seen is not None:
            raise _fail("client assertion jti has already been used") from None
        raise


async def verify_client_assertion(db: Db, assertion: str, assertion_type: str, client_id_hint: Any) -> str:
    import jwt

    token_url = f"{config.oauth_issuer()}/oauth2/token"
    issuer = config.oauth_issuer()
    if assertion_type != ASSERTION_TYPE:
        raise _fail("unsupported client_assertion_type")
    try:
        header = _b64_json(assertion.split(".")[0])
    except Exception:
        raise _fail("malformed client assertion: invalid JWT header") from None
    if not isinstance(header, dict):
        raise _fail("malformed client assertion: invalid JWT header")
    alg = header.get("alg") if isinstance(header, dict) else None
    if not isinstance(alg, str) or alg not in ASSERTION_ALGORITHMS:
        raise _fail(f"unsupported assertion signing algorithm: {alg if isinstance(alg, str) else 'undefined'}")
    try:
        unverified = jwt.decode(assertion, options={"verify_signature": False})
    except Exception:
        raise _fail("malformed client assertion: invalid JWT payload") from None
    if not isinstance(unverified, dict):
        raise _fail("malformed client assertion: invalid JWT payload")
    sub = unverified.get("sub")
    client_id = sub if sub is not None else unverified.get("iss")
    if not client_id:
        raise _fail("client assertion must contain sub or iss claim identifying the client")
    if client_id_hint and client_id_hint != client_id:
        raise _fail("client_id in body does not match assertion sub/iss")
    client = None
    if isinstance(client_id, str) and _CLIENT_ID_PATTERN.match(client_id):
        client = await maybe_one(db, repo.ASSERTION_CLIENT_GET, [client_id])
    if client is None:
        raise _fail("client not found")
    if client.get("disabled"):
        raise _fail("client is disabled")
    if client.get("tokenEndpointAuthMethod") != "private_key_jwt":
        raise _fail("client is not registered for private_key_jwt authentication")
    jwks = _client_jwks(client)
    candidates = _key_candidates(jwks, header.get("kid"))
    if not candidates and client.get("jwksUri"):
        try:
            jwks = _fetch_jwks(client["jwksUri"])
        except OAuthError:
            jwks = {"keys": []}
        candidates = _key_candidates(jwks, header.get("kid"))
    payload = _verify_signature(assertion, alg, candidates, token_url, issuer, client_id)
    audience = payload.get("aud")
    audience_list = audience if isinstance(audience, list) else [audience]
    accepted = list(dict.fromkeys([token_url, issuer]))
    expected_audience = next((item for item in audience_list if isinstance(item, str) and item in accepted), None)
    await _consume_assertion(db, client_id, payload, expected_audience)
    return client_id
