import pytest

from app.commands.load import load_commands
from app.core.errors import AppError
from app.domains.assistant.service import assistant as service
from app.domains.assistant.service.model import model_client, set_model_client

load_commands()


def test_model_client_unavailable_without_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    set_model_client(None)
    with pytest.raises(AppError) as caught:
        model_client()
    assert caught.value.code == "unavailable"


def test_model_client_override_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    fake = {"create": lambda request: {"content": []}}
    set_model_client(fake)  # type: ignore[arg-type]
    try:
        assert model_client() is fake
    finally:
        set_model_client(None)


def test_serialize_result_truncates() -> None:
    long = "x" * 20000
    shown = service._serialize_result({"v": long})
    assert shown.endswith("… (truncated; ask a narrower question)")
    assert len(shown) == 15000 + len("… (truncated; ask a narrower question)")


def test_serialize_result_short() -> None:
    assert service._serialize_result({"a": 1}) == '{"a":1}'
    assert service._serialize_result(None) == "null"


def test_text_of() -> None:
    assert service._text_of("hi") == "hi"
    assert service._text_of([{"type": "text", "text": "a"}, {"type": "tool_use", "id": "t"}, {"type": "text", "text": "b"}]) == "a\nb"
    assert service._text_of([{"type": "tool_use", "id": "t"}]) == ""
