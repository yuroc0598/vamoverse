import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from app.core.bodies import Page
from app.core.errors import AppError


def _pack(scope: str, place: Any) -> str:
    return urlsafe_b64encode(json.dumps([scope, place], separators=(",", ":")).encode()).decode().rstrip("=")


def _changed() -> AppError:
    return AppError("invalid_input", "This list changed. Start again from the top.", {"reason": "invalid_cursor", "field": "cursor"})


def unpack(cursor: str, scope: str) -> Any:
    try:
        made_for, place = json.loads(urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
    except ValueError:
        made_for, place = None, None
    if made_for != scope:
        raise _changed()
    return place


type Seen = list[str] | None

REMEMBERED = 5


def _start(names: Sequence[str], seen: Seen) -> int:
    if seen is None or not names:
        return 0
    if not seen:
        return len(names)
    at = {name: index for index, name in enumerate(names)}
    found = next((at[name] for name in seen if name in at), None)
    if found is None:
        raise _changed()
    return found + 1


@dataclass(frozen=True)
class PageRequest:
    limit: int
    scope: str
    place: Any = None

    def next_cursor(self, place: Any) -> str:
        return _pack(self.scope, place)

    def part[T](self, rows: Sequence[T], key: Callable[[T], str], seen: Seen) -> tuple[list[T], list[str]]:
        names = [key(row) for row in rows]
        start = _start(names, seen)
        end = start + self.limit
        return list(rows[start:end]), names[max(start, end - REMEMBERED) : end][::-1] if end < len(rows) else []

    def cut[T](self, rows: Sequence[T], key: Callable[[T], str]) -> tuple[list[T], str | None]:
        items, seen = self.part(rows, key, self.place)
        return items, self.next_cursor(seen) if seen else None

    def of[T](self, rows: Sequence[T], key: Callable[[T], str]) -> Page[T]:
        items, cursor = self.cut(rows, key)
        return {"items": items, "nextCursor": cursor}
