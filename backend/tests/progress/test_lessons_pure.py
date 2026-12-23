import pytest

from app.core.errors import AppError
from app.domains.progress.service.lessons import NOTE_MAX, RECAP_PREVIEW_MAX, normalize_note, recap_preview


def test_first_line():
    assert recap_preview("Great footwork today\nWork on the serve toss") == "Great footwork today"
    assert recap_preview("\n\n   \t Second  line\t here \nthird") == "Second line here"
    assert recap_preview("Windows line\r\nnext") == "Windows line"
    assert recap_preview(None) is None
    assert recap_preview("") is None
    assert recap_preview(" \n \t ") is None


def test_cut_length():
    assert recap_preview("a" * 80) == "a" * 80
    cut = recap_preview("a" * 81)
    assert cut is not None and len(cut) == 80 and cut.endswith("…")


def test_no_split_emoji():
    family = "👨‍👩‍👧"
    for lead in (76, 77, 78, 79, 80):
        out = recap_preview("a" * lead + family + family + "tail")
        assert out is not None and len(out) <= RECAP_PREVIEW_MAX
        assert "\u200d…" not in out and not out.removesuffix("…").endswith("\u200d")
    flags = recap_preview("a" * 78 + "🇺🇸🇫🇷🇩🇪 tail")
    assert flags is not None and len(flags) <= RECAP_PREVIEW_MAX


def test_normalize_note():
    assert normalize_note(None) is None
    assert normalize_note("") is None
    assert normalize_note("  hello\r\nworld  ") == "hello\nworld"
    with pytest.raises(AppError) as too_long:
        normalize_note("a" * (NOTE_MAX + 1))
    assert too_long.value.details == {"reason": "note_too_long", "field": "note", "max": NOTE_MAX}
    with pytest.raises(AppError) as invalid:
        normalize_note("ab")
    assert invalid.value.details == {"reason": "note_invalid", "field": "note"}
    with pytest.raises(AppError):
        normalize_note("lone\ud800surrogate")
