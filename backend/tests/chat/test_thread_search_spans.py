import pytest

from app.domains.chat.service.thread_search import Snippet, snippet_window, spans_in_snippet

TOKEN = "@member"


def at(body: str, nth: int = 0) -> int:
    i = -1
    for _ in range(nth + 1):
        i = body.index(TOKEN, i + 1)
    return len(body[:i].encode("utf-16-le")) // 2


def span(start: int, label: str = "Maya Chen") -> dict:
    return {"start": start, "end": start + len(TOKEN), "label": label}


def window(body: str, query: str) -> Snippet:
    return snippet_window(body, query)


def uslice(text: str, start: int, end: int) -> str:
    units = text.encode("utf-16-le", "surrogatepass")
    return units[start * 2 : end * 2].decode("utf-16-le")


@pytest.mark.parametrize(
    ("body", "query"),
    [
        ("Hi @member see you", "see"),
        ("Hi @member", "hi"),
        ("a @member b", "a"),
    ],
)
def test_short_body_returns_whole_text_with_zero_offset(body: str, query: str) -> None:
    w = window(body, query)
    assert (w["text"], w["offset"], w["start"], w["end"]) == (body, 0, 0, len(body))


def test_clipped_snippet_reports_window_and_shift() -> None:
    body = f"{'a' * 400} needle {'b' * 400}"
    w = window(body, "needle")
    assert w["text"].startswith("…") and w["text"].endswith("…")
    assert w["text"][1:-1] == body[w["start"] : w["end"]]
    assert w["offset"] == 1 - w["start"]
    assert len(w["text"]) <= 240


def test_snippet_clipped_only_at_end_has_no_leading_shift() -> None:
    w = window(f"needle {'b' * 400}", "needle")
    assert (w["start"], w["offset"]) == (0, 0)
    assert w["text"].endswith("…") and not w["text"].startswith("…")


def test_kept_span_lines_up_with_token() -> None:
    body = f"{'x' * 300} @member ok needle {'y' * 300}"
    w = window(body, "needle")
    out = spans_in_snippet([span(at(body))], w)
    assert len(out) == 1
    assert uslice(w["text"], out[0]["start"], out[0]["end"]) == TOKEN
    assert out[0]["label"] == "Maya Chen"


def test_cut_mentions_drop_and_edge_ones_keep() -> None:
    body = f"@member {'x' * 300} needle {'y' * 300} @member"
    w = window(body, "needle")
    assert spans_in_snippet([span(at(body, 0)), span(at(body, 1))], w) == []
    edge = {"start": w["start"], "end": w["start"] + len(TOKEN), "label": "A"}
    kept = spans_in_snippet([edge], w)
    assert len(kept) == 1
    assert kept[0]["start"] == edge["start"] + w["offset"]
    assert spans_in_snippet([{"start": w["start"] - 1, "end": w["start"] - 1 + len(TOKEN), "label": "A"}], w) == []
    assert len(spans_in_snippet([{"start": w["end"] - len(TOKEN), "end": w["end"], "label": "A"}], w)) == 1
    assert spans_in_snippet([{"start": w["end"] - len(TOKEN) + 1, "end": w["end"] + 1, "label": "A"}], w) == []


def test_no_shift_without_clipping_and_empty_spans() -> None:
    body = "Hi @member"
    w = window(body, "hi")
    assert spans_in_snippet([span(3)], w) == [{"start": 3, "end": 10, "label": "Maya Chen"}]
    assert spans_in_snippet(None, w) == []
    assert spans_in_snippet([], w) == []


def test_emoji_before_token_shifts_by_two() -> None:
    body = f"{'🎾' * 150} @member {'z' * 40} needle {'🎾' * 150}"
    w = window(body, "needle")
    out = spans_in_snippet([span(at(body))], w)
    assert len(out) == 1
    assert uslice(w["text"], out[0]["start"], out[0]["end"]) == TOKEN


def test_label_carries_over_unchanged() -> None:
    body = "a @member b"
    assert spans_in_snippet([{"start": 2, "end": 9, "label": "Me"}], window(body, "a"))[0]["label"] == "Me"
