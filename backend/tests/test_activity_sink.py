import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from app.core import settings
from app.core.activity import sink
from app.core.activity.config import activity_otlp
from app.core.activity.sink import _write_otlp, enqueue_activity
from tests import world


def _row(name: str) -> dict[str, Any]:
    return {"ts": world.now_utc(), "source": "test", "kind": "tap", "name": name, "props": {}}


def _names(file: Path) -> list[str]:
    return [json.loads(line)["name"] for line in file.read_text().splitlines()] if file.exists() else []


async def _written(file: Path) -> list[str]:
    for _ in range(300):
        if _names(file):
            break
        await asyncio.sleep(0.01)
    await sink.settle_activity()
    return _names(file)


async def test_rows_wait_for_the_end_of_the_batch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sink, "BATCH_MS", 30)
    settings.override({"LOG_SINK": "file", "LOG_FILE": str(tmp_path / "log")})
    enqueue_activity(_row("probe.one"))
    enqueue_activity(_row("probe.two"))
    assert _names(tmp_path / "log") == []
    assert await _written(tmp_path / "log") == ["probe.one", "probe.two"]
    enqueue_activity(_row("probe.three"))
    await asyncio.sleep(0.1)
    assert await _written(tmp_path / "log") == ["probe.one", "probe.two", "probe.three"]


async def test_two_hundred_rows_do_not_wait(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sink, "BATCH_MS", 60_000)
    settings.override({"LOG_SINK": "file", "LOG_FILE": str(tmp_path / "log")})
    for number in range(sink.BATCH_ROWS):
        enqueue_activity(_row(f"probe.{number}"))
    assert len(await _written(tmp_path / "log")) == sink.BATCH_ROWS


async def test_a_row_from_a_thread_goes_along_with_the_next_one(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sink, "BATCH_MS", 30)
    monkeypatch.setenv("LOG_SINK", "file")
    monkeypatch.setenv("LOG_FILE", str(tmp_path / "log"))
    await asyncio.to_thread(enqueue_activity, _row("probe.thread"))
    enqueue_activity(_row("probe.loop"))
    assert await _written(tmp_path / "log") == ["probe.thread", "probe.loop"]


class _Answer:
    def __init__(self, status: int) -> None:
        self.status_code = status


class _OtlpHttp:
    def __init__(self, status: int) -> None:
        self.posts: list[dict[str, Any]] = []
        self.status = status

    async def __aenter__(self) -> "_OtlpHttp":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        return None

    async def post(self, url: str, headers: dict[str, str] | None = None, content: bytes | None = None) -> _Answer:
        self.posts.append({"url": url, "headers": headers or {}, "content": content or b""})
        return _Answer(self.status)


def _httpx(status: int) -> tuple[Any, _OtlpHttp]:
    http = _OtlpHttp(status)

    def factory() -> _OtlpHttp:
        return http

    namespace = type("Httpx", (), {"AsyncClient": factory})
    return namespace, http


async def test_otlp_write_posts_hashed_rows(monkeypatch: pytest.MonkeyPatch) -> None:
    namespace, http = _httpx(200)
    monkeypatch.setattr(sink, "httpx", namespace)
    settings.override({"LOG_SINK": "otlp", "LOG_ENDPOINT": "https://logs.example/otlp", "LOG_ID_SALT": "salt", "LOG_HEADERS": "X-Key = k1, Bare"})
    try:
        await _write_otlp([_row("probe.otlp") | {"userId": "usr_" + "0" * 32, "props": {"who": "usr_" + "1" * 32, "tags": ["x", True, 2]}}])
    finally:
        settings.override(None)
    assert len(http.posts) == 1
    assert http.posts[0]["url"] == "https://logs.example/otlp"
    assert http.posts[0]["headers"]["X-Key"] == "k1"
    body = json.loads(http.posts[0]["content"].decode())
    [record] = body["resourceLogs"][0]["scopeLogs"][0]["logRecords"]
    assert record["body"] == {"stringValue": "probe.otlp"}
    fields = {field["key"]: field["value"] for field in record["attributes"]}
    assert fields["user_id"]["stringValue"].startswith("usr_") and fields["user_id"]["stringValue"] != "usr_" + "0" * 32
    assert fields["props.who"]["stringValue"].startswith("usr_") and fields["props.who"]["stringValue"] != "usr_" + "1" * 32
    assert fields["props.tags"] == {"arrayValue": {"values": [{"stringValue": "x"}, {"boolValue": True}, {"doubleValue": 2}]}}


async def test_otlp_write_needs_its_settings_and_a_working_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(RuntimeError, match="LOG_SINK=otlp"):
        await _write_otlp([])
    namespace, _ = _httpx(500)
    monkeypatch.setattr(sink, "httpx", namespace)
    settings.override({"LOG_SINK": "otlp", "LOG_ENDPOINT": "https://logs.example/otlp", "LOG_ID_SALT": "salt"})
    try:
        with pytest.raises(RuntimeError, match="answered 500"):
            await _write_otlp([])
    finally:
        settings.override(None)


def test_otlp_config_reads_its_settings() -> None:
    assert activity_otlp() is None
    settings.override({"LOG_ENDPOINT": "https://logs.example/otlp", "LOG_ID_SALT": "salt", "LOG_HEADERS": "X-Key = k1, Bare"})
    try:
        assert activity_otlp() == {"endpoint": "https://logs.example/otlp", "headers": {"X-Key": "k1"}, "salt": "salt"}
    finally:
        settings.override(None)
