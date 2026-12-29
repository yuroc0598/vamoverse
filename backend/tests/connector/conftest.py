import pytest


@pytest.fixture(autouse=True)
def _dev_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
