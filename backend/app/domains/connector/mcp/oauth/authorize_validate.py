from __future__ import annotations

import json as _json
import re
from typing import Any
from urllib.parse import urlsplit


def _parseable(value: str) -> bool:
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    if not parts.scheme:
        return False
    try:
        host = parts.hostname
        port = parts.port
    except ValueError:
        return False
    _ = port
    return not (host is not None and re.search(r"[\s\x00-\x1f\x7f]", host))


_DPOP_JKT = re.compile(r"^[A-Za-z0-9_-]{43}$")


def js_number(raw: str) -> float | None:
    text = raw.strip()
    if not text:
        return None
    try:
        if re.fullmatch(r"[+-]?0[xX][0-9a-fA-F]+", text):
            return float(int(text, 16))
        if re.fullmatch(r"[+-]?0[bB][01]+", text):
            return float(int(text, 2))
        if re.fullmatch(r"[+-]?0[oO][0-7]+", text):
            return float(int(text, 8))
        return float(text)
    except ValueError:
        return None


def _one(multi: dict[str, list[str]], key: str) -> str | list[str] | None:
    values = multi.get(key)
    if values is None:
        return None
    return values[0] if len(values) == 1 else values


def _single_params(multi: dict[str, list[str]]) -> tuple[str, str] | None:
    response_type = _one(multi, "response_type")
    if isinstance(response_type, list):
        return ("invalid_request", "response_type must be a string")
    if response_type is not None and response_type != "code":
        return ("unsupported_response_type", "response_type must be one of: code")
    for key in ("request", "request_uri", "scope", "state", "display", "ui_locales", "acr_values", "login_hint", "id_token_hint", "nonce", "code_challenge"):
        if isinstance(_one(multi, key), list):
            return ("invalid_request", f"{key} must be a string")
    redirect_uri = _one(multi, "redirect_uri")
    if isinstance(redirect_uri, list):
        return ("invalid_request", "redirect_uri must be a string")
    if isinstance(redirect_uri, str):
        if not _parseable(redirect_uri):
            return ("invalid_request", "redirect_uri: Check this field.")
        try:
            scheme = (urlsplit(redirect_uri).scheme or "").lower()
        except ValueError:
            scheme = ""
        if scheme in ("javascript", "data", "vbscript"):
            return ("invalid_request", "redirect_uri: URL cannot use javascript:, data:, or vbscript: scheme")
        if "#" in redirect_uri:
            return ("invalid_request", "redirect_uri: Redirect URI must not contain a fragment component")
    client_id = _one(multi, "client_id")
    if isinstance(client_id, list) or client_id is None:
        return ("invalid_request", "client_id must be a string")
    if client_id == "":
        return ("invalid_request", "client_id: client_id is required")
    return None


def _prompt_max_age(multi: dict[str, list[str]]) -> tuple[str, str] | None:
    prompt = _one(multi, "prompt")
    if isinstance(prompt, list):
        return ("invalid_request", "prompt must be a string")
    if isinstance(prompt, str):
        tokens = [item.strip() for item in prompt.split(" ") if item.strip()]
        if not tokens:
            return ("invalid_request", "prompt: prompt must include at least one value")
        for token in tokens:
            if token not in ("none", "consent", "login", "create", "select_account"):
                return ("invalid_request", f"prompt: unsupported prompt value: {token}")
        if "none" in tokens and len(tokens) > 1:
            return ("invalid_request", "prompt: prompt=none cannot be combined with other prompt values")
    max_age = _one(multi, "max_age")
    if isinstance(max_age, list):
        return ("invalid_request", "max_age: Check this field.")
    if isinstance(max_age, str):
        if not max_age.strip():
            return ("invalid_request", "max_age: Check this field.")
        number = js_number(max_age)
        if number is None or int(number) != number or number < 0:
            return ("invalid_request", "max_age: max_age must be a non-negative integer")
    return None


def _crypto_params(multi: dict[str, list[str]]) -> tuple[str, str] | None:
    method = _one(multi, "code_challenge_method")
    if isinstance(method, list):
        return ("invalid_request", "code_challenge_method must be a string")
    if method is not None and method != "S256":
        return ("invalid_request", "code_challenge_method must be one of: S256")
    if isinstance(_one(multi, "claims"), list):
        return ("invalid_request", "claims: Check this field.")
    dpop = _one(multi, "dpop_jkt")
    if isinstance(dpop, list):
        return ("invalid_request", "dpop_jkt must be a string")
    if isinstance(dpop, str) and not _DPOP_JKT.match(dpop):
        return ("invalid_request", "dpop_jkt: dpop_jkt must be a base64url-encoded SHA-256 JWK thumbprint")
    resources = multi.get("resource")
    if resources is not None:
        if len(resources) == 1:
            message = _resource_message(resources[0])
            if message is not None:
                return ("invalid_request", f"resource: {message}")
        else:
            for item in resources:
                if not _parseable(item):
                    return ("invalid_request", "resource: Check this field.")
            for index, item in enumerate(resources):
                message = _resource_message(item)
                if message is not None:
                    return ("invalid_request", f"resource[{index}]: {message}")
    return None


def validate_query(multi: dict[str, list[str]]) -> tuple[str, str] | None:
    return _single_params(multi) or _prompt_max_age(multi) or _crypto_params(multi)


def _resource_message(value: str) -> str | None:
    if not _parseable(value):
        return "Check this field."
    try:
        scheme = (urlsplit(value).scheme or "").lower()
    except ValueError:
        return "Check this field."
    if scheme in ("javascript", "data", "vbscript"):
        return "resource cannot use javascript:, data:, or vbscript: scheme"
    if "#" in value:
        return "resource must not contain a fragment"
    return None


def _parse_claims_object(raw: Any) -> dict[str, Any] | None:

    if raw is None:
        return None
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = _json.loads(raw)
        except ValueError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def valid_oidc_claims(raw: Any) -> bool:
    if raw is None:
        return True
    parsed = _parse_claims_object(raw)
    if parsed is None:
        return False
    for key in ("userinfo", "id_token"):
        if key in parsed and not isinstance(parsed[key], dict):
            return False
    userinfo = parsed.get("userinfo")
    if isinstance(userinfo, dict):
        for value in userinfo.values():
            if value is not None and not isinstance(value, dict):
                return False
    id_token = parsed.get("id_token")
    if isinstance(id_token, dict):
        for key, value in id_token.items():
            if key == "acr":
                if value is not None and not isinstance(value, dict):
                    return False
                if isinstance(value, dict):
                    if "essential" in value and not isinstance(value["essential"], bool):
                        return False
                    if "value" in value and not isinstance(value["value"], str):
                        return False
                    if "values" in value and (not isinstance(value["values"], list) or not all(isinstance(item, str) for item in value["values"])):
                        return False
            elif value is not None and not isinstance(value, dict):
                return False
    return True


def acr_satisfied(raw: Any) -> bool:
    parsed = _parse_claims_object(raw)
    if parsed is None:
        return raw is None
    id_token = parsed.get("id_token")
    acr = id_token.get("acr") if isinstance(id_token, dict) else None
    if not isinstance(acr, dict) or acr.get("essential") is not True:
        return True
    value = acr.get("value")
    values = acr.get("values")
    return (value is None or value == "0") and (values is None or "0" in values)


def supported_claims() -> list[str]:
    return []


def requested_userinfo_claims(raw: Any, supported: list[str] | None) -> list[str]:
    parsed = _parse_claims_object(raw)
    userinfo = parsed.get("userinfo") if isinstance(parsed, dict) else None
    if not isinstance(userinfo, dict):
        return []
    names = list(userinfo)
    if supported is None:
        return names
    allowed = set(supported)
    return [name for name in names if name in allowed]


def filter_claims_request(raw: Any, allowed: list[str]) -> dict[str, Any] | None:
    parsed = _parse_claims_object(raw)
    if parsed is None:
        return None
    if "userinfo" in parsed and not isinstance(parsed["userinfo"], dict):
        return None
    allowed_set = set(allowed)
    userinfo = {key: value for key, value in parsed.get("userinfo", {}).items() if key in allowed_set}
    filtered = dict(parsed)
    if userinfo:
        filtered["userinfo"] = userinfo
    else:
        filtered.pop("userinfo", None)
    return filtered or None
