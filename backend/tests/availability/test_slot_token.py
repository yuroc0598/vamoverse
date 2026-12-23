import pytest

from app.core import settings
from app.domains.availability.service.slot_token import court_tag, read_slot, sign_slot


@pytest.fixture(autouse=True)
def _secret() -> None:
    settings.override({"AUTH_SECRET": "test-secret-for-availability-slots"})


def _claims() -> dict:
    return {"p": "pro_x", "r": "private", "s": "2026-06-01T13:00:00.000Z", "e": "2026-06-01T14:00:00.000Z", "c": None, "$": 8000, "m": 60}


def test_round_trip() -> None:
    token = sign_slot(_claims(), now=1_000_000)
    found = read_slot(token, now=1_000_001)
    assert found == {**_claims(), "x": 1_000_000 + 600_000}


def test_expired() -> None:
    token = sign_slot(_claims(), now=1_000_000)
    assert read_slot(token, now=1_000_000 + 600_000) is None
    assert read_slot(token, now=1_000_000 + 600_001) is None


def test_tampered_payload_rejected() -> None:
    token = sign_slot(_claims(), now=1_000_000)
    payload, sig = token.split(".")
    assert read_slot(f"{payload}x.{sig}", now=1_000_000) is None
    assert read_slot(f"{payload}.{sig}x", now=1_000_000) is None
    assert read_slot(token, now=1_000_000) is not None


def test_malformed_tokens_rejected() -> None:
    assert read_slot("", now=1) is None
    assert read_slot("no-dot-here", now=1) is None
    assert read_slot("a.b.c", now=1) is None
    assert read_slot(".sig", now=1) is None
    assert read_slot("!!!.yyy", now=1) is None


def test_wrong_shape_rejected() -> None:
    token = sign_slot({**_claims(), "r": "group"}, now=1_000_000)
    assert read_slot(token, now=1_000_000) is None
    token = sign_slot({**_claims(), "m": True}, now=1_000_000)
    assert read_slot(token, now=1_000_000) is None
    token = sign_slot({k: v for k, v in _claims().items() if k != "s"}, now=1_000_000)
    assert read_slot(token, now=1_000_000) is None


def test_court_tag_stable_and_shaped() -> None:
    first = court_tag("crt_abc")
    assert first == court_tag("crt_abc")
    assert len(first) == 22
    assert court_tag("crt_other") != first
