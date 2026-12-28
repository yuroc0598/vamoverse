from __future__ import annotations

from typing import Literal, NotRequired, TypedDict


class AppRoute(TypedDict):
    pattern: str
    screen: str
    target: Literal["native", "safari"]
    query: NotRequired[list[str]]
    public: NotRequired[bool]
