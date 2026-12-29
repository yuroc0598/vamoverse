import pytest

from app.core import settings


async def test_fixture_environment_yields_dev_only_modes(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in [
        "STRIPE_SECRET_KEY",
        "RESEND_API_KEY",
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_FROM",
        "APNS_KEY_ID",
        "APNS_PRIVATE_KEY",
        "APPLE_TEAM_ID",
    ]:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PUSH_MODE", "off")
    assert settings.payments_mode() == "dev"
    assert settings.dev_payments_enabled() is True
    assert settings.email_mode() == "log"
    assert settings.sms_mode() == "log"
    assert settings.push_mode() == "off"
