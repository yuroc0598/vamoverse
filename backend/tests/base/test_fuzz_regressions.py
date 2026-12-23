from app.core import clock as vclock
from app.core import numbers, text
from app.core.activity import timeline as activity_timeline
from app.shared import navigation as navigation_lib
from app.shared import time as time_lib
from app.shared import time_display as time_display_lib
from app.shared.activity import clean_props


def test_cut_keeps_lone_surrogates() -> None:
    assert [ord(c) for c in text.cut("\ud800bc", 0, 2)] == [0xD800, ord("b")]
    assert text.cut("\udc00", 0, 5) == "\udc00"
    assert text.cut("a\ud800b", 1, 2) == "\ud800"
    assert text.cut("a\ud800b", 0, 1) == "a"
    assert text.cut("a\U0001f600b", 1, 3) == "\U0001f600"
    assert text.cut("a\U0001f600b", 1, 2) == ""
    assert text.cut("a\U0001f600b", 2, 3) == ""


def test_query_string_replaces_lone_surrogates() -> None:
    assert text.query_string([["a", "\ud800"]]) == "a=%EF%BF%BD"


def test_to_fixed_wide_values() -> None:
    assert numbers.to_fixed(583336783101045.0, 20) == "583336783101045.00000000000000000000"
    try:
        numbers.to_fixed(1.5, 101)
        raise AssertionError("expected a throw")
    except ValueError:
        pass


def test_from_ms_truncates_toward_zero() -> None:
    assert vclock.iso(vclock.from_ms(-0.5)) == "1970-01-01T00:00:00.000Z"
    assert vclock.ms(vclock.from_ms(-478982312054.1585)) == -478982312054


def test_clean_props_keeps_whole_client_floats() -> None:
    assert clean_props({"n": 2.0}, client=True) == {"n": 2}
    assert clean_props({"n": 2.5}, client=True) == {}


def test_safe_next_never_drops_the_root() -> None:
    assert navigation_lib.safe_next("/%2e%2e") == "/"
    assert navigation_lib.safe_next("/%41/../%2e?x=1") == "/?x=1"
    assert navigation_lib.safe_next("/\ud800") == "/%EF%BF%BD"
    assert navigation_lib.with_players("https://evil/s/1?players=a", ["u1"]) == "/s/1?players=a%2Cu1"


def test_time_text_pads_h23_hours() -> None:
    assert time_display_lib.format_date_time("2025-09-09T14:30:00Z", "America/Denver", {"hourCycle": "h23"}) == "Tue, Sep 9, 08:30"
    assert time_display_lib.format_date_time("2026-03-09T07:00:00Z", "America/Phoenix", {"weekday": None}) == "Mar 9, 12:00 AM"


def test_window_text_uses_plain_numbers() -> None:
    from app.shared.format_lessons import window_text

    assert window_text(48.0) == "2 days before"
    assert window_text(36.5) == "36.5 hours before"


def test_later_date_passes_through_rolling_days() -> None:
    assert time_lib.later_date("2025-02-30", "2025-01-01") == "2025-02-30"
    assert time_lib.later_date("2026-02-28", "2026-01-01") == "2026-02-28"
    assert time_lib.later_date("2026-13-01", "2026-01-01") is None


def test_timeline_booleans_print_like_javascript() -> None:
    assert activity_timeline._display(True) == "true"
    assert activity_timeline._display(False) == "false"
    assert activity_timeline._display(None) == "null"


def test_ms_rounds_negative_halves_up() -> None:
    assert vclock.ms(vclock.from_ms(-1001.5)) == -1001
    assert vclock.ms(vclock.from_ms(-1002.5)) == -1002


def test_host_status_of_known_and_fallback() -> None:
    from app.shared.events_format import host_status_of

    assert host_status_of("creator") == "creator"
    assert host_status_of(None) == "invited"
    assert host_status_of("invited") == "invited"
    assert host_status_of("zzz") == "invited"


def test_log_truncation_counts_utf16_units() -> None:
    from app.core.log import redact

    assert redact("x" * 500) == "x" * 500
    assert redact("x" * 501) == "x" * 500 + "…"
    assert redact("x" * 499 + chr(0x1F600) + "y") == "x" * 499 + chr(0xD83D) + "…"


def test_bearer_token_matches_typescript() -> None:
    from app.api.session import _BEARER
    from app.core.text import trim

    def bearer(header: str | None) -> str | None:
        if header is None:
            return None
        match = _BEARER.fullmatch(header)
        return trim(match.group(1) or "") if match else None

    assert bearer("Bearer abc") == "abc"
    assert bearer("Bearer") == ""
    assert bearer("Bearer\tabc") == "abc"
    assert bearer(" Bearer abc") is None
    assert bearer("Bearer a b") is None
    assert bearer("Bearer\x85tok") is None
