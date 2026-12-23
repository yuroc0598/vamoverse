from __future__ import annotations

import re
from urllib.parse import parse_qsl, urlsplit

from app.core.text import query_string, well_formed

_BASE = "https://app.invalid"
_BAD_NEXT = re.compile("[\x00- \\\\]")
_SCOPE = re.compile(r"^/(s|e)/")
_PATH_KEEP = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~!$&'()*+,;=:@/%")
_DOT = frozenset([".", "%2e"])
_DOTDOT = frozenset(["..", ".%2e", "%2e.", "%2e%2e"])
_ABSOLUTE = re.compile(r"\A[a-zA-Z][a-zA-Z0-9+.-]*:")


def encode_query(value: str) -> str:
    out: list[str] = []
    for char in well_formed(value):
        code = ord(char)
        if char == "%" or char == "`" or (0x21 <= code <= 0x7E and char not in '"<>'):
            out.append(char)
        else:
            for byte in char.encode("utf-8"):
                out.append("%" + format(byte, "02X"))
    return "".join(out)


def encode_path(path: str) -> str:
    out: list[str] = []
    for char in well_formed(path):
        if char in _PATH_KEEP:
            out.append(char)
        else:
            for byte in char.encode("utf-8"):
                out.append("%" + format(byte, "02X"))
    return "".join(out)


def remove_dots(path: str) -> str:
    raw = path.split("/")
    kept: list[str] = []
    trailing = False
    for i, seg in enumerate(raw):
        low = seg.lower()
        if low in _DOT:
            trailing = i == len(raw) - 1
        elif low in _DOTDOT:
            if len(kept) > 1:
                kept.pop()
            trailing = i == len(raw) - 1
        else:
            kept.append(seg)
            trailing = False
    if trailing and (not kept or kept[-1] != ""):
        kept.append("")
    out = "/".join(kept)
    if raw[:1] == [""] and not out.startswith("/"):
        out = "/" + out
    return out


def safe_next(link: str | None, fallback: str = "/today") -> str:
    if not isinstance(link, str) or not link.startswith("/") or _BAD_NEXT.search(link):
        return fallback
    if link.startswith("//"):
        return fallback
    try:
        parts = urlsplit(_BASE + link)
    except ValueError:
        return fallback
    if parts.netloc != "app.invalid":
        return fallback
    query = "?" + encode_query(parts.query) if parts.query else ""
    fragment = "#" + encode_query(parts.fragment) if parts.fragment else ""
    path = remove_dots(encode_path(parts.path)) + query + fragment
    if path.startswith(("//", "/\\")):
        return fallback
    return path


def with_players(link: str, player_ids: list[str]) -> str:
    if not player_ids:
        return link
    try:
        parts = urlsplit(link if _ABSOLUTE.match(link) else "https:" + link if link.startswith("//") else _BASE + link)
    except ValueError:
        return link
    pathname = remove_dots(encode_path(parts.path.replace("\\", "/")))
    if not _SCOPE.match(pathname):
        return link
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    kept: list[str] = []
    seen = False
    for key, value in pairs:
        if key == "players" and not seen:
            seen = True
            kept = [v for v in value.split(",") if v]
    merged = kept + player_ids
    updated: list[tuple[str, str]] = []
    placed = False
    for key, value in pairs:
        if key == "players":
            if not placed:
                placed = True
                updated.append((key, ",".join(merged)))
        else:
            updated.append((key, value))
    if not placed:
        updated.append(("players", ",".join(merged)))
    encoded = query_string(updated)
    return pathname + ("?" + encoded if encoded else "") + ("#" + encode_query(parts.fragment) if parts.fragment else "")
