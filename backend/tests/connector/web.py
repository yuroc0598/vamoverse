import pytest


@pytest.fixture
def web(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_CONNECTOR", "1")
