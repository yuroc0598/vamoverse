import pytest

from app.shared.names import first_name

NAMES = [("Maya Chen", "Maya"), ("  Maya  ", "Maya"), ("Ana\u00a0Maria Ruiz", "Ana"), ("Maya", "Maya"), ("", ""), ("  ", "  ")]


@pytest.mark.parametrize(("name", "first"), NAMES)
def test_first_name(name: str, first: str) -> None:
    assert first_name(name) == first
