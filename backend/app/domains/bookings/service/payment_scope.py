from __future__ import annotations

from collections.abc import Mapping
from typing import Any


def is_per_lesson(session: Mapping[str, Any]) -> bool:
    return session["kind"] == "private" or session["kind"] == "hitting"
