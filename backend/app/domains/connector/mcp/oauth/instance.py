from __future__ import annotations

import math
from typing import Any

from app.core import clock
from app.domains.connector.mcp.oauth import config

BASIC_CHALLENGE = 'Basic realm="oauth"'

_limits: dict[tuple[str, str], list[float]] = {}


def rate_limited(key: str, ip: str, window_seconds: int, limit: int) -> bool:
    now = clock.now().timestamp()
    slot = _limits.setdefault((key, ip), [])
    slot[:] = [seen for seen in slot if seen > now - window_seconds]
    if len(slot) >= limit:
        return True
    slot.append(now)
    return False


def rate_limit_failure(key: str, ip: str, window_seconds: int) -> OAuthError:
    now = clock.now().timestamp()
    slot = _limits.get((key, ip), [])
    last = slot[-1] if slot else now
    retry_after = max(1, math.ceil(last + window_seconds - now))
    return OAuthError("rate_limited", "Too many requests. Please try again later.", 429, {"X-Retry-After": str(retry_after)})


class OAuthError(Exception):
    def __init__(self, error: str, description: str, status: int = 400, headers: dict[str, str] | None = None, error_first: bool = False):
        super().__init__(description)
        self.error = error
        self.description = description
        self.status = status
        self.headers = headers or {}
        self.error_first = error_first

    def body(self) -> dict[str, str]:
        if self.error_first:
            return {"error": self.error, "error_description": self.description}
        return {"error_description": self.description, "error": self.error}


def challenge_headers(challenge: str) -> dict[str, str]:
    return {"WWW-Authenticate": challenge, "Access-Control-Expose-Headers": "WWW-Authenticate"}


def invalid_client(description: str, basic: bool = False) -> OAuthError:
    headers = challenge_headers(BASIC_CHALLENGE) if basic else {}
    status = 401 if basic else 400
    return OAuthError("invalid_client", description, status, headers)


def discovery_metadata() -> dict[str, Any]:
    issuer = config.oauth_issuer()
    return {
        "client_id_metadata_document_supported": True,
        "scopes_supported": ["read", "write", "offline_access"],
        "issuer": issuer,
        "authorization_endpoint": f"{issuer}/oauth2/authorize",
        "token_endpoint": f"{issuer}/oauth2/token",
        "registration_endpoint": f"{issuer}/oauth2/register",
        "introspection_endpoint": f"{issuer}/oauth2/introspect",
        "revocation_endpoint": f"{issuer}/oauth2/revoke",
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_basic", "client_secret_post", "private_key_jwt"],
        "token_endpoint_auth_signing_alg_values_supported": ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"],
        "introspection_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post", "private_key_jwt"],
        "introspection_endpoint_auth_signing_alg_values_supported": ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"],
        "revocation_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post", "private_key_jwt"],
        "revocation_endpoint_auth_signing_alg_values_supported": ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"],
        "code_challenge_methods_supported": ["S256"],
        "authorization_response_iss_parameter_supported": True,
        "dpop_signing_alg_values_supported": ["EdDSA", "ES256", "ES512", "PS256", "RS256"],
        "backchannel_logout_supported": False,
        "backchannel_logout_session_supported": False,
    }
