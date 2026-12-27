from __future__ import annotations

from collections.abc import Mapping
from typing import Any


def reported_part(owed: Mapping[str, Any]) -> tuple[int, bool]:
    sent = max(0, (owed["sentCents"] or 0) - (owed["sentBackCents"] or 0)) if owed["claimAt"] else 0
    return sent, 0 < sent < owed["cents"]


def marked_cents(owed: Mapping[str, Any]) -> int:
    sent, part = reported_part(owed)
    return sent if part else owed["cents"]
