from datetime import UTC, datetime

from app.core import settings
from app.domains.students.repo.blocks import family_match
from app.domains.students.repo.picker_display import (
    picker_guardian_sql,
    picker_provider_sql,
    picker_role_sql,
    picker_self_level_cols,
    picker_self_level_sql,
)
from app.domains.students.repo.students import booked
from app.domains.students.service.importing import invite_url, preview_invite_text
from app.domains.students.service.picker_display import picker_rating_numbers
from app.domains.students.service.student_page import prepaid_label, time_span


def test_family_sql():
    assert family_match("b.booked_by_user_id", "b.player_id") == (
        "(b.booked_by_user_id = $2 OR b.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))"
    )


def test_booked_sql():
    assert booked("c.provider_id", "p.id") == (
        "(\n  EXISTS (SELECT 1 FROM bookings bk WHERE bk.provider_id = c.provider_id AND bk.player_id = p.id"
        " AND bk.status NOT IN ('held','invited','expired','declined','requested','withdrawn','superseded'))"
        "\n  OR EXISTS (SELECT 1 FROM event_registrations er WHERE er.provider_id = c.provider_id AND er.player_id = p.id"
        " AND er.status NOT IN ('held','expired','declined')))"
    )


def test_picker_role_sql_defaults():
    assert picker_role_sql("p", "j", "g") == picker_role_sql("p", "j", "g", "'Parent'", "'Coach'")
    assert "'Coach'" in picker_role_sql("p", "j", "g")
    assert picker_role_sql("p", "j", "g", "'Guardian'", "'Mentor'").count("'Guardian'") == 1


def test_picker_fragments():
    assert picker_provider_sql("u.id") == "EXISTS (SELECT 1 FROM providers pr WHERE pr.user_id = u.id)"
    assert "guardian_user_id" in picker_guardian_sql("u.id")
    assert picker_self_level_sql("u.id") == picker_self_level_sql("u.id", "self")
    assert '"self"."selfNtrp"' in picker_self_level_cols()
    assert '"x"."xTier"' in picker_self_level_cols("x")


def test_picker_rating_numbers():
    assert picker_rating_numbers({"ntrp": 3.5, "utrSingles": 7}) == {"ntrp": 3.5, "utr": 7.0}
    assert picker_rating_numbers({"ntrp": None, "utrSingles": None}) == {"ntrp": None, "utr": None}
    assert picker_rating_numbers({"ntrp": "x", "utrSingles": True}) == {"ntrp": None, "utr": 1.0}
    assert picker_rating_numbers({}) == {"ntrp": None, "utr": None}


def test_prepaid_label():
    assert prepaid_label(["private"], 60) == "Private lessons · 60 min"
    assert prepaid_label(["group", "private"], None) == "Private lessons, group lessons"
    assert prepaid_label(["hitting"], 30) == "Paid hitting · 30 min"
    assert prepaid_label(["semi_private"], None) == "Group lessons"
    assert prepaid_label([], None) == ""


def test_time_span():
    def at(hour: int, minute: int = 0) -> datetime:
        return datetime(2026, 6, 15, hour, minute, tzinfo=UTC)

    assert time_span(at(14), at(15), "America/Los_Angeles") == "7–8 AM"
    assert time_span(at(19, 30), at(20, 45), "America/New_York") == "3:30–4:45 PM"
    assert time_span(datetime(2026, 1, 15, 0, 0, tzinfo=UTC), datetime(2026, 1, 15, 1, 0, tzinfo=UTC), "UTC") == "12–1 AM"
    assert time_span(at(11, 30), at(12, 30), "America/Los_Angeles") == "4:30–5:30 AM"


def test_invite_url():
    settings.override({"APP_URL": "https://example.com/"})
    try:
        assert invite_url("coach-slug", "abc123") == "https://example.com/p/coach-slug?invite=abc123"
    finally:
        settings.override(None)


def test_preview_invite_text():
    preview = preview_invite_text("Maya Chen, maya@example.com\nbad line\nSam Lee, +15550100123")
    assert preview["rows"][0] == {"name": "Maya Chen", "email": "maya@example.com", "phone": None}
    assert preview["skipped"] == ["bad line"]
    assert len(preview["rows"]) <= 500
