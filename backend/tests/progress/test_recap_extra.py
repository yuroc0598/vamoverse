from app.domains.progress.service.lessons import recap_preview


def test_recap_spacing_marks_stay_together() -> None:
    assert recap_preview("a" * 60 + "ा" * 6 + "b" * 40) == "a" * 60 + "ा" * 6 + "b" * 13 + "…"
    assert recap_preview("a" * 76 + "ा" * 6 + " tail") == "a" * 75 + "…"
    assert recap_preview("a" * 78 + "🇺🇸🇫🇷🇩🇪 tail") == "a" * 78 + "…"


def test_recap_whitespace_matches_javascript() -> None:
    assert recap_preview("\u202f") is None
    assert recap_preview("\x85") == "\x85"
