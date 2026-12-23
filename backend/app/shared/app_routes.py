from __future__ import annotations

import re
from typing import Literal, NotRequired, TypedDict
from urllib.parse import parse_qsl, unquote, urlsplit

from app.shared.navigation import encode_path, remove_dots
from app.shared.wording import APP_ROUTES

_BASE = "https://app.invalid"
_BAD_PCT = re.compile(r"%(?![0-9A-Fa-f]{2})")
_STRIP_CHARS = " \x00\x01\x02\x03\x04\x05\x06\x07\x08\x0b\x0c\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f"


class AppRoute(TypedDict):
    pattern: str
    screen: str
    target: Literal["native", "safari"]
    query: NotRequired[list[str]]
    public: NotRequired[bool]


class RouteMatch(TypedDict):
    route: AppRoute
    params: dict[str, str]
    query: dict[str, str]


def match_app_route(link: str) -> RouteMatch | None:
    cleaned = re.sub(r"[\t\n\r]", "", link).strip(_STRIP_CHARS)
    try:
        full = urlsplit(cleaned)
    except ValueError:
        return None
    segments = [s for s in remove_dots(encode_path(full.path.replace("\\", "/"))).split("/") if s]
    query_pairs = parse_qsl(full.query, keep_blank_values=True)
    query_first: dict[str, str] = {}
    for key, value in query_pairs:
        if key not in query_first:
            query_first[key] = value
    for route in APP_ROUTES:
        pattern = [s for s in route["pattern"].split("/") if s]
        if len(pattern) != len(segments):
            continue
        params: dict[str, str] = {}
        matched = True
        for piece, segment in zip(pattern, segments, strict=True):
            if not piece.startswith(":"):
                if piece != segment:
                    matched = False
                    break
            else:
                if _BAD_PCT.search(segment):
                    matched = False
                    break
                try:
                    params[piece[1:]] = unquote(segment, encoding="utf-8", errors="strict")
                except ValueError:
                    matched = False
                    break
        if not matched:
            continue
        query: dict[str, str] = {}
        for key in route.get("query", []):
            if key in query_first:
                query[key] = query_first[key]
        return {"route": route, "params": params, "query": query}
    return None
