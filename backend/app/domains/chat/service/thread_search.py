from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import text
from app.core.db import Db
from app.core.errors import fail
from app.domains.chat.repo import thread_search as repo
from app.domains.chat.service.cursor import parse_cursor
from app.domains.chat.service.read_entitlement import require_read_entitlement
from app.domains.chat.service.reading import present_messages

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import MentionSpan, SearchSender, ThreadSearchHit, ThreadSearchPage

THREAD_SEARCH_PAGE = 20

THREAD_SEARCH_MAX = 50

THREAD_SEARCH_QUERY_MAX = 80

THREAD_SEARCH_SNIPPET = 240


class Snippet(TypedDict):
    text: str
    offset: int
    start: int
    end: int


def _utf16_unit(body: str, at: int) -> int:
    units = body.encode("utf-16-le", "surrogatepass")
    if at < 0 or at * 2 + 2 > len(units):
        return 0
    return int.from_bytes(units[at * 2 : at * 2 + 2], "little")


def _is_trail_surrogate(body: str, at: int) -> bool:
    return 0xDC00 <= _utf16_unit(body, at) <= 0xDFFF


def snippet_window(body: str, query: str, size: int = THREAD_SEARCH_SNIPPET) -> Snippet:
    total = text.length(body)
    if total <= size:
        return {"text": body, "offset": 0, "start": 0, "end": total}
    at = _find_folded(body, query)
    content = size - 2
    start = max(min(at - ((content - text.length(query)) // 2), total - content), 0)
    end = min(start + content, total)
    if start > 0 and _is_trail_surrogate(body, start):
        start += 1
    if end < total and _is_trail_surrogate(body, end):
        end -= 1
    lead = "…" if start > 0 else ""
    tail = "…" if end < total else ""
    return {"text": f"{lead}{text.cut(body, start, end)}{tail}", "offset": len(lead) - start, "start": start, "end": end}


def _find_folded(body: str, query: str) -> int:
    at = body.lower().encode("utf-16-le", "surrogatepass").find(query.lower().encode("utf-16-le", "surrogatepass")) // 2
    return max(at, 0)


def spans_in_snippet(spans: list[MentionSpan] | tuple[MentionSpan, ...] | None, snippet: Snippet) -> list[MentionSpan]:
    if not spans:
        return []
    return [
        {"start": span["start"] + snippet["offset"], "end": span["end"] + snippet["offset"], "label": span["label"]}
        for span in spans
        if span["start"] >= snippet["start"] and span["end"] <= snippet["end"]
    ]


async def search_thread(db: Db, actor: Actor, conversation_id: str, q: str, after: str | None = None, limit: int | None = None) -> ThreadSearchPage:
    needle = text.trim(q)
    if not needle or text.length(needle) > THREAD_SEARCH_QUERY_MAX:
        raise fail.bad_request("Enter a shorter word to find messages.")
    cursor = parse_cursor(after)
    size = min(max(int(limit if limit is not None else THREAD_SEARCH_PAGE), 1), THREAD_SEARCH_MAX)
    convo = await require_read_entitlement(db, actor, conversation_id)
    rows = await db.query(
        repo.search_sql(cursor is not None),
        [conversation_id, actor["userId"], needle, size + 1, cursor["at"] if cursor else None, cursor["id"] if cursor else None],
    )
    page = rows[:size]
    presented = await present_messages(db, actor, convo, page)
    await require_read_entitlement(db, actor, conversation_id)
    items: list[ThreadSearchHit] = []
    folded = needle.lower()
    for message in presented:
        if folded not in message["body"].lower():
            continue
        snippet = snippet_window(message["body"], needle)
        spans = spans_in_snippet(message.get("mentionSpans"), snippet)
        sender: SearchSender = {
            "label": message["senderName"],
            "shownAs": message["senderShownAs"] or "real",
            "mine": message["mine"],
        }
        if spans:
            items.append(
                {
                    "messageId": message["id"],
                    "text": snippet["text"],
                    "mentionSpans": spans,
                    "sentAt": message["createdAt"],
                    "sender": sender,
                }
            )
        else:
            items.append({"messageId": message["id"], "text": snippet["text"], "sentAt": message["createdAt"], "sender": sender})
    return {"items": items, "next": f"{page[-1]['cursor']}~{page[-1]['id']}" if len(rows) > size else None}
