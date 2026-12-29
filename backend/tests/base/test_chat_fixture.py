from __future__ import annotations

import pytest

from app.core import db
from scripts.seed.fixture_chat import chat_requests_preflight, seed_chat_requests_fixture
from scripts.seed.runner import seed

RAILS = {
    "PUSH_MODE": "off",
    "LOG_SINK": "off",
    "CHAT_REQUESTS_FIXTURE_OPT_IN": "disposable-owned-db",
    "DATABASE_URL": "postgres://postgres@127.0.0.1:5432/postgres",
}
FORBIDDEN = [
    "RESEND_API_KEY",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_FROM",
    "APNS_KEY_ID",
    "APNS_PRIVATE_KEY",
    "APPLE_TEAM_ID",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_PRO_PRICE_ID",
]


def test_preflight_accepts_exactly_the_owned_fake_only_rails() -> None:
    assert chat_requests_preflight(dict(RAILS)) == []
    assert any("CHAT_REQUESTS_FIXTURE_OPT_IN" in f for f in chat_requests_preflight({**RAILS, "CHAT_REQUESTS_FIXTURE_OPT_IN": None}))
    assert any("PUSH_MODE=off" in f for f in chat_requests_preflight({**RAILS, "PUSH_MODE": None}))
    assert any("PUSH_MODE=off" in f for f in chat_requests_preflight({**RAILS, "PUSH_MODE": "log"}))
    assert any("LOG_SINK=off" in f for f in chat_requests_preflight({**RAILS, "LOG_SINK": None}))
    assert any("loopback" in f for f in chat_requests_preflight({**RAILS, "DATABASE_URL": "postgres://u@db.example.com/x"}))
    assert any("loopback" in f for f in chat_requests_preflight({**RAILS, "DATABASE_URL": None}))
    assert any("dev payments" in f for f in chat_requests_preflight({**RAILS, "NODE_ENV": "production"}))
    for name in FORBIDDEN:
        assert any(name in f for f in chat_requests_preflight({**RAILS, name: "x"})), name


async def _totals() -> dict[str, int]:
    out = {}
    for key, table in [
        ("requests", "connection_requests"),
        ("notifications", "notifications"),
        ("limits", "rate_limits"),
        ("connections", "connections"),
        ("messages", "messages"),
        ("devices", "devices"),
        ("players", "players"),
        ("users", "users"),
    ]:
        [row] = await db.db.query(f"SELECT count(*)::int AS n FROM {table}")
        out[key] = row["n"]
    return out


async def _rails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PUSH_MODE", "off")
    monkeypatch.setenv("LOG_SINK", "off")
    monkeypatch.setenv("CHAT_REQUESTS_FIXTURE_OPT_IN", "disposable-owned-db")
    for name in FORBIDDEN:
        monkeypatch.delenv(name, raising=False)


async def test_fixture_refuses_with_no_write_when_a_rail_is_wrong(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    assert await seed() is True
    before = await _totals()
    monkeypatch.delenv("CHAT_REQUESTS_FIXTURE_OPT_IN", raising=False)
    with pytest.raises(RuntimeError, match="CHAT_REQUESTS_FIXTURE_OPT_IN"):
        await seed_chat_requests_fixture()
    await _rails(monkeypatch)
    monkeypatch.setenv("RESEND_API_KEY", "x")
    with pytest.raises(RuntimeError, match="RESEND_API_KEY must not be set"):
        await seed_chat_requests_fixture()
    assert await _totals() == before
