import re
from collections.abc import Iterable, Sequence
from typing import Any
from urllib.parse import quote, quote_plus

import pyuca

from app.core.numbers import to_text
from app.core.whitespace import SPACE

SPACES = re.compile(f"[{re.escape(SPACE)}]+")
WORDS = {None: "null", True: "true", False: "false"}

_collator: Any = None


def trim(s: str) -> str:
    return s.strip(SPACE)


def is_blank(s: str) -> bool:
    return trim(s) == ""


def collapse_space(s: str) -> str:
    return SPACES.sub(" ", s)


def split_words(s: str) -> list[str]:
    return [word for word in SPACES.split(s) if word]


def _units(s: str) -> bytes:
    return s.encode("utf-16-le", "surrogatepass")


def _high(unit: int) -> bool:
    return 0xD800 <= unit <= 0xDBFF


def _low(unit: int) -> bool:
    return 0xDC00 <= unit <= 0xDFFF


def length(s: str) -> int:
    return len(_units(s)) // 2


def code_points(s: str) -> int:
    return len(s)


def cut(s: str, start: int, end: int | None = None) -> str:
    units = _units(s)
    codes = [int.from_bytes(units[i : i + 2], "little") for i in range(0, len(units), 2)]
    size = len(codes)
    first = max(size + start, 0) if start < 0 else min(start, size)
    last = size if end is None else max(size + end, 0) if end < 0 else min(end, size)
    if last < first:
        last = first
    if first > 0 and first < size and _low(codes[first]) and _high(codes[first - 1]):
        first += 1
    if last > first and last < size and _high(codes[last - 1]) and _low(codes[last]):
        last -= 1
    return b"".join(unit.to_bytes(2, "little") for unit in codes[first:last]).decode("utf-16-le", "surrogatepass")


def well_formed(s: str) -> str:
    return s.encode("utf-16", "surrogatepass").decode("utf-16", "replace")


def sort_key(s: str) -> tuple[int, ...]:
    global _collator
    collator = _collator
    if collator is None:
        collator = _collator = pyuca.Collator()
    return collator.sort_key(s)


def compare(a: str, b: str) -> int:
    left, right = sort_key(a), sort_key(b)
    return (left > right) - (left < right)


def shown(value: object) -> str:
    if value is None or isinstance(value, bool):
        return WORDS[value]
    return to_text(value) if isinstance(value, float) else str(value)


def fill(template: str, **values: object) -> str:
    for name, value in values.items():
        template = template.replace(f"{{{name}}}", shown(value))
    return template


fill_all = fill


def count_text(forms: str, n: int) -> str:
    one, sep, many = forms.partition("|")
    picked = many if sep and n != 1 else (one if sep else forms)
    return fill(picked, n=n)


def encode_uri_component(s: str) -> str:
    return quote(s, safe="!*'()")


def _form(s: str) -> str:
    return quote_plus(well_formed(s), safe="*").replace("~", "%7E")


def query_string(pairs: Iterable[Sequence[str]]) -> str:
    return "&".join(f"{_form(name)}={_form(value)}" for name, value in pairs)
