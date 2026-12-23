from __future__ import annotations

import ipaddress
from typing import Any
from urllib.parse import parse_qsl, urlsplit

from app.core import settings
from app.domains.connector.mcp.oauth.instance import OAuthError

FORM_MEDIA = "application/x-www-form-urlencoded"
JSON_MEDIA = "application/json"
DEFAULT_MEDIA = "text/plain;charset=UTF-8"
_LOOPBACK_BUCKET = "127.0.0.1"
_SHARED_BUCKET = "no-trusted-ip"
_DANGEROUS = ("javascript:", "data:", "vbscript:")


def rate_bucket(forwarded_for: str | None, *, shared: bool = False) -> str:
    if not shared and forwarded_for:
        entries = [part.strip() for part in forwarded_for.split(",") if part.strip()]
        if len(entries) == 1:
            try:
                parsed = ipaddress.ip_address(entries[0])
            except ValueError:
                parsed = None
            if parsed is not None:
                if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped is not None:
                    return str(parsed.ipv4_mapped)
                if isinstance(parsed, ipaddress.IPv6Address):
                    return parsed.exploded.lower()
                return str(parsed)
    if settings.is_production():
        return _SHARED_BUCKET
    return _LOOPBACK_BUCKET


def content_type_of(headers: Any) -> str:
    value = headers.get("content-type")
    return value if isinstance(value, str) and value else DEFAULT_MEDIA


def unsupported_media(content_type: str, allowed: str) -> dict[str, str]:
    return {"message": f'Content-Type "{content_type}" is not allowed. Allowed types: {allowed}', "code": "UNSUPPORTED_MEDIA_TYPE"}


def required_media(allowed: str) -> dict[str, str]:
    return {"message": f"Content-Type is required. Allowed types: {allowed}", "code": "UNSUPPORTED_MEDIA_TYPE"}


def is_form_media(content_type: str) -> bool:
    return FORM_MEDIA in content_type.lower()


def _field_must_be_string(body: Any, field: str) -> None:
    if body.get(field) is not None and not isinstance(body.get(field), str):
        raise OAuthError("invalid_request", f"{field} must be a string", 400, error_first=True)


def validate_token_body(body: dict[str, Any]) -> None:
    grant_type = body.get("grant_type")
    if not isinstance(grant_type, str):
        raise OAuthError("invalid_request", "grant_type must be a string", 400, error_first=True)
    trimmed = grant_type.strip()
    if not trimmed:
        raise OAuthError("invalid_request", "grant_type: Check this field.", 400, error_first=True)
    body["grant_type"] = trimmed
    for field in ("client_id", "client_secret", "client_assertion", "client_assertion_type", "code", "code_verifier", "refresh_token", "scope"):
        _field_must_be_string(body, field)
    redirect_uri = body.get("redirect_uri")
    if redirect_uri is not None:
        if not isinstance(redirect_uri, str):
            raise OAuthError("invalid_request", "redirect_uri must be a string", 400, error_first=True)
        check_redirect_syntax(redirect_uri)
    resource = body.get("resource")
    if resource is not None:
        if not isinstance(resource, str):
            raise OAuthError("invalid_request", "resource must be a string", 400, error_first=True)
        check_resource_syntax(resource)


def validate_client_body(body: dict[str, Any], *, token_required: bool) -> None:
    for field in ("client_id", "client_secret", "client_assertion", "client_assertion_type"):
        _field_must_be_string(body, field)
    token = body.get("token")
    if token_required and not isinstance(token, str):
        raise OAuthError("invalid_request", "token must be a string", 400, error_first=True)
    _field_must_be_string(body, "token_type_hint")


def validate_userinfo_body(body: dict[str, Any]) -> None:
    _field_must_be_string(body, "access_token")


def _absolute(value: str) -> bool:
    try:
        return bool(urlsplit(value).scheme)
    except ValueError:
        return False


def _parseable_parts(value: str) -> Any:
    parts = urlsplit(value)
    hostname = parts.hostname
    if parts.scheme.lower() in ("http", "https") and not hostname:
        raise ValueError("missing host")
    if hostname is not None and any(char in hostname for char in (" ", "\t", "\n", "\r")):
        raise ValueError("bad host")
    _ = parts.port
    return parts


def parse_pairs(text: str) -> list[tuple[str, str]]:
    return parse_qsl(text, keep_blank_values=True)


def form_dict(pairs: list[tuple[str, str]]) -> dict[str, Any]:
    return dict(pairs)


def wants_json_response(headers: Any) -> bool:
    if headers.get("sec-fetch-mode") == "cors":
        return True
    return "application/json" in (headers.get("accept") or "")


def check_redirect_syntax(value: str) -> None:
    if not _absolute(value):
        raise OAuthError("invalid_request", "redirect_uri: Check this field.", 400, error_first=True)
    try:
        parts = _parseable_parts(value)
    except ValueError:
        raise OAuthError("invalid_request", "redirect_uri: URL must be parseable", 400, error_first=True) from None
    if f"{parts.scheme.lower()}:" in _DANGEROUS:
        raise OAuthError("invalid_request", "redirect_uri: URL cannot use javascript:, data:, or vbscript: scheme", 400, error_first=True)
    if "#" in value:
        raise OAuthError("invalid_request", "redirect_uri: Redirect URI must not contain a fragment component", 400, error_first=True)


def _can_parse_resource(value: str) -> bool:
    stripped = value.strip(" \t\n\r")
    if not stripped:
        return False
    try:
        parts = urlsplit(stripped)
    except ValueError:
        return False
    if not parts.scheme:
        return False
    netloc = parts.netloc
    if any(char in netloc for char in (" ", "\t", "\n", "\r")):
        return False
    try:
        _ = parts.port
    except ValueError:
        return False
    return True


def check_resource_syntax(value: str) -> None:
    if not _can_parse_resource(value):
        raise OAuthError("invalid_request", "resource: Check this field.", 400, error_first=True)
    if "#" in value:
        raise OAuthError("invalid_request", "resource: resource must not contain a fragment", 400, error_first=True)
    scheme = urlsplit(value.strip(" \t\n\r")).scheme.lower()
    if f"{scheme}:" in _DANGEROUS:
        raise OAuthError("invalid_request", "resource: resource cannot use javascript:, data:, or vbscript: scheme", 400, error_first=True)
