import math
from collections.abc import Mapping

from app.core.text import trim
from app.domains.students.types import RatingNumbers


def _number(value: object) -> float:
    if value is None:
        return float("nan")
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        s = trim(value)
        if s == "":
            return 0.0
        try:
            return float(s)
        except ValueError:
            return float("nan")
    return float("nan")


def picker_rating_numbers(r: Mapping[str, object]) -> RatingNumbers:
    n = _number(r.get("ntrp"))
    u = _number(r.get("utrSingles"))
    return {"ntrp": n if math.isfinite(n) else None, "utr": u if math.isfinite(u) else None}
