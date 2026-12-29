import pytest

from app.domains.accounts.service.fixture_otp import fixture_otp_code, fixture_otp_ttl_ms


def _isolated(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("VAMO_FIXTURE_OPT_IN", "self-play")
    monkeypatch.setenv("DATABASE_URL", "postgresql://127.0.0.1:5433/postgres")
    monkeypatch.setenv("VAMO_FIXTURE_DISPOSABLE_DB", "127.0.0.1:5433")
    monkeypatch.setenv("VAMO_FIXTURE_EGRESS", "allowlisted-policy")
    monkeypatch.setenv("PUSH_MODE", "off")
    monkeypatch.setenv("LOG_SINK", "off")


def test_fixture_otp_stays_off_without_opt_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("VAMO_FIXTURE_OTP_CODE", raising=False)
    monkeypatch.delenv("VAMO_FIXTURE_OTP_TTL_SECONDS", raising=False)
    assert fixture_otp_code() is None
    assert fixture_otp_ttl_ms() is None
    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("VAMO_FIXTURE_OTP_CODE", "123456")
    monkeypatch.setenv("VAMO_FIXTURE_OTP_TTL_SECONDS", "60")
    assert fixture_otp_code() is None
    assert fixture_otp_ttl_ms() is None


def test_fixture_otp_needs_the_isolated_fixture_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("VAMO_FIXTURE_OTP_CODE", "123456")
    with pytest.raises(RuntimeError):
        fixture_otp_code()
    monkeypatch.setenv("VAMO_FIXTURE_OTP_TTL_SECONDS", "60")
    with pytest.raises(RuntimeError):
        fixture_otp_ttl_ms()


def test_fixture_otp_reads_code_and_ttl_in_the_fixture_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    _isolated(monkeypatch)
    monkeypatch.setenv("VAMO_FIXTURE_OTP_CODE", "123456")
    assert fixture_otp_code() == "123456"
    monkeypatch.setenv("VAMO_FIXTURE_OTP_TTL_SECONDS", "90")
    assert fixture_otp_ttl_ms() == 90000


@pytest.mark.parametrize("raw", ["soon", "0", "-5"])
def test_fixture_otp_rejects_a_bad_ttl(monkeypatch: pytest.MonkeyPatch, raw: str) -> None:
    _isolated(monkeypatch)
    monkeypatch.setenv("VAMO_FIXTURE_OTP_TTL_SECONDS", raw)
    with pytest.raises(RuntimeError):
        fixture_otp_ttl_ms()
