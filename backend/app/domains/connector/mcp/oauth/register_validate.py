from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

from app.core import text
from app.domains.connector.mcp.oauth import cimd_validate
from app.domains.connector.mcp.oauth import hosts as oauth_hosts
from app.domains.connector.mcp.oauth.instance import OAuthError

_EC_CURVE_ALG = {"P-256": "ES256", "P-384": "ES384", "P-521": "ES512"}
_PRIVATE_ALGS = ("RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA")
_PRIVATE_MEMBERS = ("d", "p", "q", "dp", "dq", "qi", "oth", "priv")


def _redirect_uri_issue(value: Any, index: int | None) -> str | None:
    field = "redirect_uris" if index is None else f"redirect_uris[{index}]"
    if not isinstance(value, str):
        return f"{field} must be a string"
    try:
        parts = urlsplit(value)
        parseable = bool(parts.scheme)
    except ValueError:
        parseable = False
    if not parseable:
        return f"{field}: Invalid URL"
    scheme = (parts.scheme or "").lower()
    if scheme in ("javascript", "data", "vbscript"):
        return f"{field}: URL cannot use javascript:, data:, or vbscript: scheme"
    if "#" in value:
        return f"{field}: Redirect URI must not contain a fragment component"
    return None


def _head_part(body: dict[str, Any]) -> tuple[str, str] | None:
    uris = body.get("redirect_uris")
    if uris is not None:
        if not isinstance(uris, list):
            return ("invalid_redirect_uri", "redirect_uris must be a array")
        if not uris:
            return ("invalid_redirect_uri", "redirect_uris: Check this field.")
        for index, item in enumerate(uris):
            issue = _redirect_uri_issue(item, index)
            if issue is not None:
                return ("invalid_redirect_uri", issue)
    scope = body.get("scope")
    if scope is not None and not isinstance(scope, str):
        return ("invalid_client_metadata", "scope must be a string")
    for key in ("client_name", "client_uri", "logo_uri", "tos_uri", "policy_uri", "software_id", "software_version", "software_statement"):
        if body.get(key) is not None and not isinstance(body[key], str):
            return ("invalid_client_metadata", f"{key} must be a string")
    if isinstance(body.get("client_name"), str) and not text.trim(body["client_name"]):
        return ("invalid_client_metadata", "client_name: client_name cannot be empty")
    contacts = body.get("contacts")
    if contacts is not None:
        if not isinstance(contacts, list):
            return ("invalid_client_metadata", "contacts must be a array")
        if not contacts:
            return ("invalid_client_metadata", "contacts: Check this field.")
        for index, item in enumerate(contacts):
            if not isinstance(item, str):
                return ("invalid_client_metadata", f"contacts[{index}] must be a string")
            if not item:
                return ("invalid_client_metadata", f"contacts[{index}]: Check this field.")
    return None


def _mid_part(body: dict[str, Any]) -> tuple[str, str] | None:
    plo = body.get("post_logout_redirect_uris")
    if plo is not None:
        if not isinstance(plo, list):
            return ("invalid_redirect_uri", "post_logout_redirect_uris must be a array")
        for index, item in enumerate(plo):
            issue = _redirect_uri_issue(item, index)
            if issue is not None:
                return ("invalid_redirect_uri", issue.replace("redirect_uris", "post_logout_redirect_uris"))
    backchannel = body.get("backchannel_logout_uri")
    if backchannel is not None and not isinstance(backchannel, str):
        return ("invalid_client_metadata", "backchannel_logout_uri must be a string")
    session_required = body.get("backchannel_logout_session_required")
    if session_required is not None and not isinstance(session_required, bool):
        return ("invalid_client_metadata", "backchannel_logout_session_required must be a boolean")
    method = body.get("token_endpoint_auth_method")
    if method is not None:
        if not isinstance(method, str):
            return ("invalid_client_metadata", "token_endpoint_auth_method must be a string")
        if not method.strip():
            return ("invalid_client_metadata", "token_endpoint_auth_method: Check this field.")
    return None


def _tail_part(body: dict[str, Any]) -> tuple[str, str] | None:
    jwks = body.get("jwks")
    if jwks is not None:
        if not isinstance(jwks, dict):
            return ("invalid_client_metadata", "jwks must be a object")
        keys = jwks.get("keys")
        if not isinstance(keys, list):
            return ("invalid_client_metadata", "jwks.keys must be a array")
        if not keys:
            return ("invalid_client_metadata", "jwks.keys: Check this field.")
        for index, item in enumerate(keys):
            if not isinstance(item, dict):
                return ("invalid_client_metadata", f"jwks.keys[{index}] must be a record")
    jwks_uri = body.get("jwks_uri")
    if jwks_uri is not None and not isinstance(jwks_uri, str):
        return ("invalid_client_metadata", "jwks_uri must be a string")
    grant_types = body.get("grant_types")
    if grant_types is not None:
        if not isinstance(grant_types, list):
            return ("invalid_client_metadata", "grant_types must be a array")
        if not grant_types:
            return ("invalid_client_metadata", "grant_types: Check this field.")
        for index, item in enumerate(grant_types):
            if not isinstance(item, str):
                return ("invalid_client_metadata", f"grant_types[{index}] must be a string")
            if not item.strip():
                return ("invalid_client_metadata", f"grant_types[{index}]: Check this field.")
    response_types = body.get("response_types")
    if response_types is not None:
        if not isinstance(response_types, list):
            return ("invalid_client_metadata", "response_types must be a array")
        for index, item in enumerate(response_types):
            if item != "code":
                return ("invalid_client_metadata", f"response_types[{index}] must be one of: code")
    application_type = body.get("application_type")
    if application_type is not None and application_type not in ("web", "native"):
        return ("invalid_client_metadata", "application_type must be one of: web, native")
    subject_type = body.get("subject_type")
    if subject_type is not None and subject_type not in ("public", "pairwise"):
        return ("invalid_client_metadata", "subject_type must be one of: public, pairwise")
    dpop = body.get("dpop_bound_access_tokens")
    if dpop is not None and not isinstance(dpop, bool):
        return ("invalid_client_metadata", "dpop_bound_access_tokens must be a boolean")
    resources = body.get("resources")
    if resources is not None:
        if not isinstance(resources, list):
            return ("invalid_target", "resources must be a array")
        for index, item in enumerate(resources):
            if not isinstance(item, str):
                return ("invalid_target", f"resources[{index}] must be a string")
    if body.get("skip_consent") is not None:
        return ("invalid_client_metadata", "skip_consent must be a never")
    return None


def validate_registration_body(body: Any) -> tuple[str, str] | None:
    if isinstance(body, list):
        return ("invalid_client_metadata", "Check this field.")
    if not isinstance(body, dict):
        return ("invalid_client_metadata", "Check this field.")
    return _head_part(body) or _mid_part(body) or _tail_part(body)


def validate_jwks_content(jwks: dict[str, Any]) -> str | None:
    keys = jwks.get("keys") if isinstance(jwks, dict) else None
    if not isinstance(keys, list) or not keys:
        return "jwks must be an RFC 7517 JWK Set object with a non-empty keys array"
    for key in keys:
        if not isinstance(key, dict):
            return "jwks keys must be supported public JWKs with required key parameters"
        if key.get("kty") == "oct" or "k" in key or any(name in key for name in _PRIVATE_MEMBERS):
            return "jwks must contain only public asymmetric keys"
        if not supported_public_jwk(key):
            return "jwks keys must be supported public JWKs with required key parameters"
        if not supported_jwt_alg(key):
            return "jwks key alg must be supported for private_key_jwt and compatible with its key type and signing curve"
    return None


def supported_public_jwk(key: dict[str, Any]) -> bool:
    kind = key.get("kty")
    if kind == "RSA":
        return isinstance(key.get("n"), str) and bool(key.get("n")) and isinstance(key.get("e"), str) and bool(key.get("e"))
    if kind == "EC":
        return key.get("crv") in _EC_CURVE_ALG and isinstance(key.get("x"), str) and bool(key.get("x")) and isinstance(key.get("y"), str) and bool(key.get("y"))
    if kind == "OKP":
        return key.get("crv") == "Ed25519" and isinstance(key.get("x"), str) and bool(key.get("x"))
    return False


def supported_jwt_alg(key: dict[str, Any]) -> bool:
    alg = key.get("alg")
    if alg is None:
        return True
    if not isinstance(alg, str) or alg not in _PRIVATE_ALGS:
        return False
    kind = key.get("kty")
    if kind == "RSA":
        return alg.startswith(("RS", "PS"))
    if kind == "EC":
        crv = key.get("crv")
        return _EC_CURVE_ALG.get(crv) == alg if isinstance(crv, str) else False
    if kind == "OKP":
        return alg == "EdDSA"
    return False


def validate_jwks_uri(uri: str) -> str | None:
    try:
        parts = urlsplit(uri)
    except ValueError:
        return "jwks_uri must be a valid URL"
    if not parts.scheme or not parts.hostname:
        return "jwks_uri must be a valid URL"
    if parts.scheme != "https":
        return "jwks_uri must use HTTPS"
    if parts.username or parts.password:
        return "jwks_uri must not contain credentials"
    if "#" in uri:
        return "jwks_uri must not include a fragment component"
    if not oauth_hosts.is_public_routable_host(parts.hostname):
        return "jwks_uri must not point to a private or reserved address"
    return None


def _raw_http_host(uri: str) -> str | None:
    match = re.match(r"^http://([^/?#]*)", uri, re.IGNORECASE)
    if not match:
        return None
    authority = match.group(1)
    host_port = authority[authority.rfind("@") + 1 :]
    if host_port.startswith("["):
        end = host_port.find("]")
        return host_port[: end + 1].lower() if end >= 0 else None
    return (host_port.split(":")[0] or "").lower()


def _exact_loopback_http(uri: str) -> bool:
    return _raw_http_host(uri) in ("localhost", "127.0.0.1", "[::1]")


def _non_http(uri: str) -> bool:
    try:
        return urlsplit(uri).scheme.lower() not in ("http", "https")
    except ValueError:
        return False


def infer_application_type(redirect_uris: list[str]) -> str:
    for uri in redirect_uris:
        if _non_http(uri) or _exact_loopback_http(uri):
            return "native"
    return "web"


def validate_client_redirect_uri(uri: str, application_type: str) -> None:
    try:
        url = urlsplit(uri)
        if not url.scheme:
            raise ValueError("no scheme")
    except ValueError:
        raise OAuthError("invalid_redirect_uri", f"redirect URI must be an absolute URI: {uri}") from None
    if "#" in uri or url.username or url.password:
        raise OAuthError("invalid_redirect_uri", f"redirect URI must not include credentials or a fragment: {uri}")
    if re.match(r"^localhost\.+$", url.hostname or "", re.IGNORECASE):
        raise OAuthError("invalid_redirect_uri", f"redirect URI localhost must not include trailing dots: {uri}")
    is_redirect_loopback = oauth_hosts.is_loopback_ip(url.hostname or "") or (url.hostname or "") == "localhost"
    if application_type == "web":
        if url.scheme == "http" and not oauth_hosts.is_loopback_host(url.netloc.split("@")[-1]):
            raise OAuthError("invalid_redirect_uri", f"web clients require https redirect URIs on non-loopback hosts: {uri}")
        if url.scheme != "https" or is_redirect_loopback:
            raise OAuthError("invalid_redirect_uri", f"web clients require https redirect URIs on non-loopback hosts: {uri}")
        return
    if url.scheme == "https":
        if is_redirect_loopback:
            raise OAuthError("invalid_redirect_uri", f"native clients must not use https loopback redirect URIs: {uri}")
        return
    if url.scheme == "http":
        if _exact_loopback_http(uri):
            return
        if not oauth_hosts.is_loopback_host(url.netloc.split("@")[-1]):
            raise OAuthError(
                "invalid_redirect_uri",
                f"native clients may use http only on the exact loopback hosts localhost, 127.0.0.1, or [::1]: {uri}",
            )
        raise OAuthError(
            "invalid_redirect_uri",
            f"native clients may use http only on the exact loopback hosts localhost, 127.0.0.1, or [::1]: {uri}",
        )
    if not cimd_validate.is_native_redirect(uri):
        raise OAuthError(
            "invalid_redirect_uri",
            "native private-use redirect URI schemes must not use a reserved scheme; they must be an authority-free reverse-domain URI"
            f" or a custom-scheme URI with a host and a path: {uri}",
        )
