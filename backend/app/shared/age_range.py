from __future__ import annotations

from typing import Literal

from app.shared.wording import AGE_RANGE_MAX

OfferingAudience = Literal["adults", "juniors", "all"]


def audience_for_age_range(low: float | None, high: float | None, fallback: OfferingAudience) -> OfferingAudience:
    if low is None and high is None:
        return fallback
    if low is not None and low >= AGE_RANGE_MAX:
        return "adults"
    if high is not None and high < AGE_RANGE_MAX:
        return "juniors"
    return "all"
