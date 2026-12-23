from __future__ import annotations

import re
from typing import TYPE_CHECKING

from app.core import text
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.chat.types import PersonSpan, SpanPerson, SpanPronoun


def _esc(s: str) -> str:
    return re.sub(r"([.*+?^${}()|[\]\\])", r"\\\1", s)


def person_spans(body: str, people: list[SpanPerson], viewer: SpanPerson, pronouns: list[SpanPronoun] | None = None) -> list[PersonSpan]:
    spans: list[PersonSpan] = []

    def push(user_id: str, name: str, start: int, length: int) -> None:
        spans.append({"userId": user_id, "start": start, "length": length, "name": name})

    by_name: dict[str, list[SpanPerson]] = {}
    for p in people:
        f = first_name(p["name"])
        if not f:
            continue
        by_name.setdefault(f, []).append(p)
    for f, members in by_name.items():
        owners = list({p["userId"]: p for p in members}.values())
        if len(owners) != 1:
            continue
        for m in re.finditer(f"(?<!\\w){_esc(f)}(?!\\w)", body, re.ASCII):
            push(owners[0]["userId"], f, text.length(body[: m.start()]), text.length(f))
    viewer_first = first_name(viewer["name"])
    for m in re.finditer(r"\b[Yy]ou\b|\byour\b", body, re.ASCII):
        push(viewer["userId"], viewer_first, text.length(body[: m.start()]), text.length(m.group(0)))
    for pr in pronouns or []:
        for m in re.finditer(f"(?<!\\w){_esc(pr['word'])}(?!\\w)", body, re.ASCII):
            push(pr["userId"], pr["name"], text.length(body[: m.start()]), text.length(pr["word"]))
    spans.sort(key=lambda s: s["start"])
    return spans
