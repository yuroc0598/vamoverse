import math
import re
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal, localcontext

from app.core.whitespace import SPACE

DECIMAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
OTHER_BASE = re.compile(r"0(?:[xX][0-9a-fA-F]+|[bB][01]+|[oO][0-7]+)")
INFINITE = {"Infinity": math.inf, "+Infinity": math.inf, "-Infinity": -math.inf}


def parse_number(s: str) -> float:
    given = s.strip(SPACE)
    if given in INFINITE:
        return INFINITE[given]
    if OTHER_BASE.fullmatch(given):
        return float(int(given, 0))
    if DECIMAL.fullmatch(given):
        return float(given)
    return math.nan if given else 0.0


def round_half_up(x: float) -> int:
    return x if isinstance(x, int) else int((Decimal(x) + Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR))


def to_text(x: float) -> str:
    if isinstance(x, int):
        return str(x)
    if not math.isfinite(x):
        return "NaN" if math.isnan(x) else "Infinity" if x > 0 else "-Infinity"
    if x == 0:
        return "0"
    if 1e-6 <= abs(x) < 1e21:
        return format(Decimal(repr(x)), "f").removesuffix(".0")
    return re.sub(r"e([+-])0*(\d)", r"e\1\2", repr(x))


def to_fixed(x: float, digits: int) -> str:
    if not math.isfinite(x) or abs(x) >= 1e21:
        return to_text(x)
    if not 0 <= digits <= 100:
        raise ValueError("to_fixed digits must be between 0 and 100")
    with localcontext() as ctx:
        ctx.prec = max(28, len(str(abs(int(x)))) + digits + 2) if x else 28
        size = Decimal(x).copy_abs().quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
    return f"{'-' if x < 0 else ''}{size:.{digits}f}"
