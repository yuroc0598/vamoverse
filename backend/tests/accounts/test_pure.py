from __future__ import annotations

import pytest

from app.core import settings
from app.core.errors import AppError
from app.domains.accounts.service import players as players_svc
from app.domains.accounts.service.accounts import normalize_about_me, normalize_email, normalize_phone
from app.domains.accounts.service.calendar_scope import calendar_scope_marker
from app.domains.accounts.service.chat_boundary import chat_boundary_matches, chat_boundary_of
from app.domains.accounts.service.find_boundary import GUEST_FIND_BOUNDARY, find_boundary_of
from app.domains.accounts.service.fixture_otp import fixture_otp_code, fixture_otp_ttl_ms
from app.domains.accounts.service.passwords import check_password, password_matches, same_secret
from app.domains.accounts.service.pay_scope import pay_scope_of

SECRETS = {"LINK_SECRET": "test-link-secret", "AUTH_SECRET": "test-auth-secret", "NODE_ENV": "test", "VAMO_FIXTURE_OPT_IN": "self-play"}


@pytest.fixture(autouse=True)
def _secrets():
    settings.override(SECRETS)
    yield
    settings.override(None)


def test_chat_boundary_vectors():
    assert chat_boundary_of("aus_testkey") == "E7iDafJcHcUr5ugl6hXBkz"
    assert chat_boundary_matches("aus_testkey", "E7iDafJcHcUr5ugl6hXBkz") is True
    assert chat_boundary_matches("aus_testkey", "x" * 22) is False
    assert chat_boundary_matches("aus_testkey", None) is False


def test_find_boundary_vectors():
    assert find_boundary_of("aus_testkey") == "e7LH3oFlkyr8gMRJVEL1yR"
    assert GUEST_FIND_BOUNDARY == "guest"


def test_scope_markers_sort_inputs():
    assert calendar_scope_marker("aus_testkey", "usr_1", [{"key": "b", "label": "B"}, {"key": "a", "label": "A"}]) == "3aykR1Kws74ux8ycC51rFA"
    assert pay_scope_of("aus_testkey", "usr_1", "bkg_1") == "0gPFPsiQ-GDQGIeMnRPyRA"


def test_same_is_length_checked():
    assert same_secret("abc", "abc") is True
    assert same_secret("abc", "abd") is False
    assert same_secret("abc", "abcd") is False


async def test_scrypt_vector():
    stored = "scrypt$16384$8$1$ABEiM0RVZneImaq7zN3u/w==$T44zVadcxTtBvXbCCT/QqNqYrsaqu8O3e8UETzYGEsk="
    assert await password_matches("TestPass123", stored) is True
    assert await password_matches("testpass123", stored) is False
    assert await password_matches("TestPass123", "bogus") is False


def test_check_password_messages():
    with pytest.raises(AppError) as weak:
        check_password("short")
    assert weak.value.message == "Use at least 8 characters."
    assert weak.value.details is not None
    for common in ["password", "aaaaaaaa", "Vamoverse1"]:
        with pytest.raises(AppError) as easy:
            check_password(common)
        assert easy.value.message == "That password is too easy to guess. Pick another one."
    check_password("TestPass123!")
    check_password("correct horse")


def test_normalize_phone_vectors():
    assert normalize_phone("+14155550132") == "+14155550132"
    assert normalize_phone("4155550132") == "+14155550132"
    assert normalize_phone("14155550132") == "+14155550132"
    assert normalize_phone("  +1 415-555-0132  ") == "+14155550132"
    assert normalize_phone("") is None
    with pytest.raises(AppError):
        normalize_phone("abc")
    with pytest.raises(AppError):
        normalize_phone("+9999999999999999")


def test_normalize_email_vectors():
    assert normalize_email("A@B.COM") == "a@b.com"
    assert normalize_email("  x@y.zz  ") == "x@y.zz"
    assert normalize_email("") is None
    assert normalize_email(None) is None


def test_normalize_about_me():
    assert normalize_about_me(None) is None
    assert normalize_about_me("   ") is None
    assert normalize_about_me("hi\r\nthere") == "hi\nthere"
    assert normalize_about_me("x" * 500) == "x" * 500
    with pytest.raises(AppError) as too_long:
        normalize_about_me("x" * 501)
    assert too_long.value.details and too_long.value.details["reason"] == "about_me_too_long"
    with pytest.raises(AppError) as bad_char:
        normalize_about_me("hi\x07there")
    assert bad_char.value.details and bad_char.value.details["reason"] == "about_me_invalid"


def test_resolve_level_branches():
    with pytest.raises(AppError) as both:
        players_svc.resolve_level(None, {"utrSingles": 5.0, "tier": "new"}, {"junior": False, "required": False})
    assert both.value.details and both.value.details["reason"] == "tier_with_rating"
    assert players_svc.resolve_level(None, {"tier": "red_ball"}, {"junior": True, "required": False})["tier"] == "red_ball"
    with pytest.raises(AppError) as junior_only:
        players_svc.resolve_level(None, {"tier": "red_ball"}, {"junior": False, "required": False})
    assert junior_only.value.details and junior_only.value.details["reason"] == "tier_juniors_only"
    with pytest.raises(AppError) as missing:
        players_svc.resolve_level(None, {}, {"junior": False, "required": True})
    assert missing.value.details and missing.value.details["reason"] == "rating_or_tier_missing"
    with pytest.raises(AppError) as removal:
        players_svc.resolve_level(
            {"utrSingles": 5.0, "utrDoubles": None, "ntrp": None, "wtn": None, "tier": None, "utrProfileId": None},
            {"utrSingles": None, "utrDoubles": None, "ntrp": None, "wtn": None, "tier": None, "utrProfileId": None},
            {"junior": False, "required": False},
        )
    assert removal.value.details and removal.value.details["reason"] == "rating_or_tier_required"


def test_age_and_ratings():
    assert players_svc.age_on("2010-06-15", "2026-06-14") == 15
    assert players_svc.age_on("2010-06-15", "2026-06-15") == 16
    assert players_svc.effective_birth_date({"birthDate": None, "birthYear": 2012}) == "2012-12-31"
    assert players_svc.effective_birth_date({"birthDate": "2012-03-04", "birthYear": None}) == "2012-03-04"
    assert players_svc.has_level({"utrSingles": None, "utrDoubles": None, "ntrp": None, "wtn": None, "tier": None}) is False
    assert players_svc.has_level({"utrSingles": None, "utrDoubles": None, "ntrp": 3.5, "wtn": None, "tier": None}) is True
    assert players_svc.player_ratings({"utrSingles": 5.0, "utrDoubles": None, "ntrp": None, "wtn": None, "utrProfileId": None}) == [
        {"system": "utr_singles", "value": 5.0, "source": "self_reported"}
    ]


def test_fixture_otp_off_by_default():
    settings.override({"NODE_ENV": "test"})
    assert fixture_otp_code() is None
    assert fixture_otp_ttl_ms() is None
