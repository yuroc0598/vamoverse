from __future__ import annotations

import re
from urllib.parse import urlsplit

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
