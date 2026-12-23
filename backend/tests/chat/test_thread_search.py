from app.core import text
from app.domains.chat.service.thread_search import snippet_window, spans_in_snippet
from app.domains.chat.types import MentionSpan

TOKEN = "@member"


def token_at(body: str, nth: int = 0) -> int:
    at = -1
    for _ in range(nth + 1):
        at = body.index(TOKEN, at + 1)
    return len(body[:at].encode("utf-16-le")) // 2


def span(start: int, label: str = "Maya Chen") -> MentionSpan:
    return {"start": start, "end": start + len(TOKEN), "label": label}


def test_whole_body_untouched_when_it_fits() -> None:
    body = "Hi @member see you"
    assert snippet_window(body, "see") == {"text": body, "offset": 0, "start": 0, "end": 18}


def test_clipped_snippet_reports_window_and_shift() -> None:
    body = f"{'a' * 400} needle {'b' * 400}"
    window = snippet_window(body, "needle")
    assert window["text"].startswith("…")
    assert window["text"].endswith("…")
    assert window["text"][1:-1] == body[window["start"] : window["end"]]
    assert window["offset"] == 1 - window["start"]
    assert len(window["text"]) <= 240
    assert window == {"text": window["text"], "offset": -284, "start": 285, "end": 523}


def test_snippet_clipped_only_at_end_has_no_leading_shift() -> None:
    body = f"needle {'b' * 400}"
    window = snippet_window(body, "needle")
    assert window["start"] == 0
    assert window["offset"] == 0
    assert window["text"].endswith("…")
    assert not window["text"].startswith("…")


def test_emoji_snippet_matches_typescript() -> None:
    body = f"{'🎾' * 150} @member {'z' * 40} needle {'🎾' * 150}"
    assert snippet_window(body, "needle")["start"] == 234
    window = snippet_window(body, "needle")
    assert (window["offset"], window["start"], window["end"]) == (-233, 234, 471)


def test_span_shifts_to_snippet_positions() -> None:
    body = f"{'x' * 300} @member ok needle {'y' * 300}"
    window = snippet_window(body, "needle")
    out = spans_in_snippet([span(token_at(body))], window)
    assert len(out) == 1
    assert text.cut(window["text"], out[0]["start"], out[0]["end"]) == TOKEN
    assert out[0]["label"] == "Maya Chen"


def test_cut_mentions_dropped_whole_ones_kept() -> None:
    body = f"@member {'x' * 300} needle {'y' * 300} @member"
    window = snippet_window(body, "needle")
    assert spans_in_snippet([span(token_at(body, 0)), span(token_at(body, 1))], window) == []
    edge = MentionSpan(start=window["start"], end=window["start"] + len(TOKEN), label="A")
    kept = spans_in_snippet([edge], window)
    assert len(kept) == 1
    assert kept[0]["start"] == edge["start"] + window["offset"]
    assert spans_in_snippet([MentionSpan(start=window["start"] - 1, end=window["start"] - 1 + len(TOKEN), label="A")], window) == []
    assert len(spans_in_snippet([MentionSpan(start=window["end"] - len(TOKEN), end=window["end"], label="A")], window)) == 1
    assert spans_in_snippet([MentionSpan(start=window["end"] - len(TOKEN) + 1, end=window["end"] + 1, label="A")], window) == []


def test_no_shift_when_nothing_clipped() -> None:
    body = "Hi @member"
    window = snippet_window(body, "hi")
    assert spans_in_snippet([span(3)], window) == [MentionSpan(start=3, end=10, label="Maya Chen")]
    assert spans_in_snippet(None, window) == []
    assert spans_in_snippet([], window) == []


def test_emoji_before_token_shifts_by_two() -> None:
    body = f"{'🎾' * 150} @member {'z' * 40} needle {'🎾' * 150}"
    window = snippet_window(body, "needle")
    out = spans_in_snippet([span(token_at(body))], window)
    assert len(out) == 1
    assert text.cut(window["text"], out[0]["start"], out[0]["end"]) == TOKEN


def test_label_carried_over_unchanged() -> None:
    body = "a @member b"
    assert spans_in_snippet([MentionSpan(start=2, end=9, label="Me")], snippet_window(body, "a"))[0]["label"] == "Me"
