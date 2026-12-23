from __future__ import annotations

from typing import Literal

from app.core.numbers import to_text
from app.shared.wording import AGE_RANGE_MAX, AGE_RANGE_MIN

OfferingAudience = Literal["adults", "juniors", "all"]


def age_range_label(low: int | None, high: int | None) -> str:
    lo = low if low is not None else AGE_RANGE_MIN
    hi = high if high is not None else AGE_RANGE_MAX
    if lo == AGE_RANGE_MIN and hi == AGE_RANGE_MAX:
        return "All ages"
    if lo == hi:
        return "18+" if lo == AGE_RANGE_MAX else to_text(float(lo))
    if hi == AGE_RANGE_MAX:
        return to_text(float(lo)) + "\u201318+"
    return to_text(float(lo)) + "\u2013" + to_text(float(hi))


def audience_for_age_range(low: float | None, high: float | None, fallback: OfferingAudience) -> OfferingAudience:
    if low is None and high is None:
        return fallback
    if low is not None and low >= AGE_RANGE_MAX:
        return "adults"
    if high is not None and high < AGE_RANGE_MAX:
        return "juniors"
    return "all"
