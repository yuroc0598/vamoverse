import os

import pytest

from app.api.methods import allow_header
from app.core import background, settings
from app.core.json import loads


async def test_background_work_finishes_when_settle_returns() -> None:
    ran: list[str] = []

    async def work() -> None:
        ran.append("done")

    background.after("probe", work())
    assert ran == []
    await background.settle()
    assert ran == ["done"]


async def test_background_failures_do_not_stop_settle() -> None:
    async def boom() -> None:
        raise RuntimeError("probe")

    background.after("probe", boom())
    await background.settle()


def test_json_refuses_javascript_constants() -> None:
    with pytest.raises(ValueError):
        loads("[NaN]")
    with pytest.raises(ValueError):
        loads('{"a": Infinity}')
    assert loads('{"a": 1, "b": [null, true]}') == {"a": 1, "b": [None, True]}


def test_missing_production_config_names_what_is_not_set() -> None:
    expected = [name for name in settings.REQUIRED_IN_PRODUCTION if not (os.environ.get(name) or "").strip()]
    assert expected != []
    settings.override({"NODE_ENV": "production"})
    try:
        assert settings.missing_production_config() == expected
        settings.override({**dict.fromkeys(settings.REQUIRED_IN_PRODUCTION, "set"), "NODE_ENV": "production"})
        assert settings.missing_production_config() == []
    finally:
        settings.override(None)
    assert settings.missing_production_config() == []


def test_allow_header_names_options_head_and_get() -> None:
    assert allow_header({"GET", "POST"}) == "GET, HEAD, OPTIONS, POST"
    assert allow_header({"POST"}) == "OPTIONS, POST"
    assert allow_header({"GET", "HEAD", "OPTIONS", "DELETE"}) == "DELETE, GET, HEAD, OPTIONS"
