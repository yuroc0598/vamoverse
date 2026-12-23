from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

from app.core import text

__all__ = ["is_cimd_client_id_url_candidate", "validate_cimd_metadata", "validate_client_id_url"]

REVERSE_DOMAIN_SCHEME = re.compile(r"^[a-z](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$", re.ASCII | re.IGNORECASE)
NON_PRIVATE_USE_SCHEMES = frozenset(
    {
        "http:",
        "https:",
        "ws:",
        "wss:",
        "file:",
        "ftp:",
        "mailto:",
        "javascript:",
        "data:",
        "vbscript:",
        "blob:",
        "about:",
        "view-source:",
    }
)
DOT_SEGMENT = re.compile(r"/(?:\.|%2e)(?:\.|%2e)?(?:/|$|#|\?)", re.IGNORECASE)
SYMMETRIC_AUTH_METHODS = frozenset({"client_secret_post", "client_secret_basic", "client_secret_jwt"})
CIMD_FORBIDDEN_FIELDS = frozenset(
    {
        "disabled",
        "client_secret",
        "client_secret_expires_at",
        "client_id_issued_at",
        "skip_consent",
        "enable_end_session",
        "require_pkce",
        "reference_id",
        "user_id",
        "resources",
        "clientSecret",
        "clientDiscoveryId",
        "skipConsent",
        "enableEndSession",
        "requirePKCE",
        "referenceId",
        "userId",
        "clientId",
        "applicationType",
        "tokenEndpointAuthMethod",
        "redirectUris",
        "postLogoutRedirectUris",
        "grantTypes",
        "responseTypes",
        "scopes",
        "expiresAt",
        "createdAt",
        "updatedAt",
        "softwareId",
        "softwareVersion",
        "softwareStatement",
        "backchannelLogoutUri",
        "backchannelLogoutSessionRequired",
        "jwksUri",
        "dpopBoundAccessTokens",
        "subjectType",
    }
)
CLOUD_METADATA_HOSTS = frozenset({"metadata.google.internal", "metadata.goog", "metadata", "instance-data", "instance-data.ec2.internal"})


def ip_family(ip: str) -> int:
    parts = ip.split(".")
    if len(parts) == 4 and all(part.isdigit() and len(part) <= 3 and int(part) <= 255 for part in parts):
        return 4
    if ":" in ip:
        return 6
    return 0


def is_public_ip(ip: str) -> bool:
    family = ip_family(ip)
    if family == 4:
        first, second = (int(part) for part in ip.split(".")[:2])
        if first == 10:
            return False
        if first == 172 and 16 <= second <= 31:
            return False
        if first == 192 and second == 168:
            return False
        if first == 127:
            return False
        if first == 169 and second == 254:
            return False
        if first == 0:
            return False
        return not first >= 224
    if family == 6:
        lower = ip.lower()
        if lower == "::1" or lower == "::":
            return False
        if lower.startswith(("fc", "fd")):
            return False
        if lower.startswith(("fe80", "fe90", "fea", "feb")):
            return False
        if lower.startswith("ff"):
            return False
        if lower == "::ffff:127.0.0.1":
            return False
        match = re.fullmatch(r"::ffff:(\d+\.\d+\.\d+\.\d+)", lower)
        return not (match and not is_public_ip(match.group(1)))
    return False


def is_loopback_host(host: str) -> bool:
    cleaned = host.lower()
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    if cleaned == "localhost":
        return True
    family = ip_family(cleaned)
    if family == 4:
        return cleaned.split(".")[0] == "127" or cleaned == "0.0.0.0"
    if family == 6:
        return cleaned == "::1" or cleaned == "::"
    return False


def _strip_host(host: str) -> str:
    cleaned = host.strip().lower().rstrip(".")
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    percent = cleaned.find("%")
    if percent != -1:
        cleaned = cleaned[:percent]
    return cleaned


def is_public_routable_host(host: str) -> bool:
    cleaned = _strip_host(host)
    if not cleaned or cleaned in CLOUD_METADATA_HOSTS or cleaned == "localhost" or cleaned.endswith(".localhost"):
        return False
    if ip_family(cleaned) == 4:
        octets = [int(part) for part in cleaned.split(".")]
        first, second = octets[0], octets[1]
        if cleaned in ("0.0.0.0", "255.255.255.255"):
            return False
        if first == 127 or first == 10 or (first == 172 and 16 <= second <= 31) or (first == 192 and second == 168):
            return False
        if (first == 169 and second == 254) or (first == 100 and 64 <= second <= 127):
            return False
        if (first == 192 and second == 0) or (first == 198 and second in (18, 19, 51)) or (first == 203 and second == 0):
            return False
        if first == 198 and second == 18:
            return False
        return not (first >= 224 or first == 0)
    if ip_family(cleaned) == 6:
        if cleaned in ("::1", "::"):
            return False
        if cleaned.startswith(("fc", "fd")):
            return False
        if cleaned.startswith(("fe80", "fe90", "fea", "feb")):
            return False
        if cleaned.startswith("ff"):
            return False
        if cleaned.startswith("2001:db8:") or cleaned == "2001:db8::":
            return False
        match = re.fullmatch(r"::ffff:(\d+\.\d+\.\d+\.\d+)", cleaned)
        if match:
            return is_public_routable_host(match.group(1))
        return cleaned.startswith(("2", "3"))
    return True


def is_cimd_client_id_url_candidate(client_id: str) -> bool:
    return client_id.startswith(("https://", "http://"))


def validate_client_id_url(url: str) -> str | None:
    if DOT_SEGMENT.search(url):
        return "client_id URL MUST NOT contain dot segments"
    if "#" in url:
        return "client_id URL MUST NOT contain a fragment"
    try:
        parts = urlsplit(url)
        if not parts.hostname:
            raise ValueError("no host")
    except ValueError:
        return "client_id is not a valid URL"
    if parts.scheme != "https":
        return "client_id URL must use HTTPS"
    if not url.lower().startswith("https://") or "\\" in url:
        return "client_id URL MUST use an explicit HTTPS authority form"
    rest = url[len("https://") :]
    at = next((i for i, char in enumerate(rest) if char in "/?#"), -1)
    if at == 0:
        return "client_id URL MUST use an explicit HTTPS authority form"
    if at < 0 or rest[at] != "/":
        return "client_id URL MUST contain an explicit path component"
    if parts.username or parts.password:
        return "client_id URL MUST NOT contain credentials"
    if not is_public_routable_host(parts.hostname):
        return "client_id URL must not target a private or reserved address"
    return None


def is_native_redirect(uri: str) -> bool:
    try:
        parts = urlsplit(uri)
    except ValueError:
        return False
    if parts.scheme in ("http", "https", ""):
        return False
    if parts.hostname:
        if parts.scheme.lower() + ":" in NON_PRIVATE_USE_SCHEMES:
            return False
        return parts.path.startswith("/")
    specific = uri[len(parts.scheme) + 1 :] if uri.lower().startswith(parts.scheme.lower() + ":") else ""
    return specific.startswith("/") and not specific.startswith("//") and REVERSE_DOMAIN_SCHEME.match(parts.scheme or "") is not None


def _is_absolute_redirect(uri: str) -> bool:
    try:
        parts = urlsplit(uri)
    except ValueError:
        return False
    if parts.scheme in ("http", "https"):
        return bool(parts.hostname)
    return is_native_redirect(uri)


def _cimd_identity(client_id_url: str, raw: dict[str, Any], metadata_profile: str) -> dict[str, Any] | tuple[str, Any]:
    for field in raw:
        if field in CIMD_FORBIDDEN_FIELDS:
            return {"valid": False, "error": f'metadata document MUST NOT contain "{field}"'}
    client_id = raw.get("client_id")
    if not isinstance(client_id, str):
        return {"valid": False, "error": "metadata document: client_id must be a string"}
    redirects = raw.get("redirect_uris")
    if redirects is not None and (not isinstance(redirects, list) or not redirects or any(not isinstance(item, str) for item in redirects)):
        return {"valid": False, "error": "metadata document: redirect_uris must be a non-empty array of strings"}
    if client_id != client_id_url:
        return {"valid": False, "error": f'client_id "{client_id}" does not match the metadata document URL'}
    if metadata_profile == "mcp-2026-07-28" and not (isinstance(raw.get("client_name"), str) and text.trim(raw["client_name"])):
        return {"valid": False, "error": "client_name must be a non-empty string"}
    for field in ("backchannel_logout_uri", "backchannel_logout_session_required"):
        if raw.get(field) is not None:
            return {"valid": False, "error": f'metadata document MUST NOT contain "{field}"'}
    return client_id, redirects


def _cimd_auth_method(raw: dict[str, Any]) -> dict[str, Any] | None:
    method = raw.get("token_endpoint_auth_method")
    if isinstance(method, str):
        if method in SYMMETRIC_AUTH_METHODS:
            return {"valid": False, "error": f'symmetric auth method "{method}" is prohibited for Client ID Metadata Document clients'}
        if method not in ("none", "private_key_jwt"):
            return {"valid": False, "error": 'token_endpoint_auth_method must be "none" or "private_key_jwt" for Client ID Metadata Document clients'}
        if method == "private_key_jwt" and not raw.get("jwks") and not raw.get("jwks_uri"):
            return {"valid": False, "error": "private_key_jwt requires either jwks or jwks_uri in the metadata document"}
    jwks_uri = raw.get("jwks_uri")
    if isinstance(jwks_uri, str):
        try:
            parts = urlsplit(jwks_uri)
            if not parts.hostname:
                raise ValueError("no host")
        except ValueError:
            return {"valid": False, "error": "jwks_uri must be a valid URL"}
        if parts.username or parts.password:
            return {"valid": False, "error": "jwks_uri must not contain credentials"}
        if "#" in jwks_uri:
            return {"valid": False, "error": "jwks_uri must not contain a fragment"}
    return None


def _cimd_page_uris(raw: dict[str, Any]) -> dict[str, Any] | None:
    for field in ("client_uri", "logo_uri", "tos_uri", "policy_uri"):
        value = raw.get(field)
        if value is None:
            continue
        if not isinstance(value, str):
            return {"valid": False, "error": f"{field} must be a string"}
        try:
            parts = urlsplit(value)
            if not parts.hostname:
                raise ValueError("no host")
        except ValueError:
            return {"valid": False, "error": f"{field} is not a valid URL"}
        if parts.scheme not in ("https", "http"):
            return {"valid": False, "error": f"{field} must use HTTP(S)"}
        if parts.username or parts.password:
            return {"valid": False, "error": f"{field} must not contain credentials"}
        if not is_public_routable_host(parts.hostname):
            return {"valid": False, "error": f"{field} must not point to a private or reserved address"}
    return None


def validate_cimd_metadata(client_id_url: str, raw: Any, metadata_profile: str = "mcp-2026-07-28") -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {"valid": False, "error": "metadata document is not a JSON object"}
    identity = _cimd_identity(client_id_url, raw, metadata_profile)
    if isinstance(identity, dict):
        return identity
    _client_id, redirects = identity
    failed = _cimd_auth_method(raw)
    if failed is not None:
        return failed
    if metadata_profile == "mcp-2026-07-28" and not redirects:
        return {"valid": False, "error": "redirect_uris must be a non-empty array of absolute HTTP(S) or private-use URIs"}
    if redirects and not all(_is_absolute_redirect(item) for item in redirects):
        return {"valid": False, "error": "redirect_uris must be a non-empty array of absolute HTTP(S) or private-use URIs"}
    failed = _cimd_page_uris(raw)
    if failed is not None:
        return failed
    try:
        client_origin = urlsplit(client_id_url)
        origin = f"{client_origin.scheme}://{client_origin.netloc}".lower()
    except ValueError:
        return {"valid": False, "error": "client_id is not a valid URL"}
    for key in ("post_logout_redirect_uris",):
        value = raw.get(key)
        if value is None:
            continue
        values = [value] if isinstance(value, str) else (value if isinstance(value, list) and all(isinstance(item, str) for item in value) else None)
        if values is None:
            return {"valid": False, "error": f"{key} must be a string or an array of strings"}
        for item in values:
            try:
                parts = urlsplit(item)
                if not parts.hostname and not is_native_redirect(item):
                    raise ValueError("no host")
            except ValueError:
                return {"valid": False, "error": f'{key} contains an invalid URL: "{item}"'}
            if is_native_redirect(item):
                continue
            if parts.scheme not in ("https", "http"):
                return {"valid": False, "error": f"all values for {key} must use HTTP(S) or a private-use scheme"}
            item_origin = f"{parts.scheme}://{parts.netloc}".lower()
            loopback_ok = parts.scheme in ("http", "https") and is_loopback_host(parts.hostname or "")
            if item_origin != origin and not loopback_ok:
                return {"valid": False, "error": f'{key} value "{item}" must have the same origin as client_id ({origin})'}
    metadata = dict(raw)
    metadata["token_endpoint_auth_method"] = raw.get("token_endpoint_auth_method") or "none"
    return {"valid": True, "metadata": metadata}
