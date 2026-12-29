from datetime import timedelta

import httpx
import pytest
from fastapi import Request

from app.api.dev_requests import count_dev_requests, note_dev_request
from app.api.http import _from_this_machine, from_website, require_dev_request, require_website
from app.core import clock, db, settings
from app.core.errors import AppError
from app.main import app
from tests import world


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def _request(host: str = "api.test", forwarded: str | None = None, key: str | None = None) -> Request:
    headers = [(b"host", host.encode())]
    if forwarded is not None:
        headers.append((b"x-forwarded-for", forwarded.encode()))
    if key is not None:
        headers.append((b"x-vamo-dev-key", key.encode()))
    return Request({"type": "http", "headers": headers})


def test_only_this_machine_passes_without_a_key() -> None:
    assert _from_this_machine(_request("127.0.0.1")) is True
    assert _from_this_machine(_request("[::1]:8000")) is True
    assert _from_this_machine(_request("localhost", "127.0.0.1")) is True
    assert _from_this_machine(_request("example.com")) is False
    assert _from_this_machine(_request("localhost", "127.0.0.1, 10.0.0.1")) is False


def test_dev_calls_need_the_key_or_the_machine() -> None:
    settings.override({"VAMO_DEV_KEY": "test"})
    try:
        require_dev_request(_request(key="test"))
        with pytest.raises(AppError):
            require_dev_request(_request(key="wrong"))
        settings.override({"NODE_ENV": "production", "VAMO_DEV_KEY": "test"})
        with pytest.raises(AppError):
            require_dev_request(_request(key="test"))
    finally:
        settings.override(None)
    require_dev_request(_request("127.0.0.1"))
    with pytest.raises(AppError):
        require_dev_request(_request())


def test_only_the_website_passes_its_gate() -> None:
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        good = Request({"type": "http", "headers": [(b"x-vamo-internal-key", b"between-us")]})
        assert from_website(good) is True
        require_website(good)
        bad = Request({"type": "http", "headers": [(b"x-vamo-internal-key", b"wrong")]})
        assert from_website(bad) is False
        with pytest.raises(AppError):
            require_website(bad)
        with pytest.raises(AppError):
            require_website(_request())
    finally:
        settings.override(None)


def test_count_dev_requests_forgets_old_calls() -> None:
    request = Request({"type": "http", "method": "GET", "path": "/"})
    user, other = "usr_" + "e" * 32, "usr_" + "f" * 32
    note_dev_request(request, user)
    note_dev_request(request, other)
    assert (count_dev_requests(request, user, 60), count_dev_requests(request, "usr_" + "0" * 32, 60)) == (1, 0)
    clock.pin(world.now_utc() + timedelta(seconds=61))
    try:
        assert count_dev_requests(request, user, 60) == 0
    finally:
        clock.pin(None)


async def test_dev_next_resets_and_reports(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    player = await world.player()
    key = {"X-Vamo-Dev-Key": "test"}
    async with await _client() as api:
        assert (await api.post("/api/dev/next", json={"email": player["email"], "next": "setPassword"})).status_code == 404
        assert (await api.post("/api/dev/next", content="{oops", headers={**key, "Content-Type": "application/json"})).status_code == 400
        assert (await api.post("/api/dev/next", headers=key, json={"email": "nope", "next": "setup"})).status_code == 400
        assert (await api.post("/api/dev/next", headers=key, json={"email": "nobody@example.com", "next": "setup"})).status_code == 404
        reset = await api.post("/api/dev/next", headers=key, json={"email": player["email"], "next": "setup"})
        assert reset.json() == {"data": {"ok": True, "next": "setup"}}
        setup = await api.post("/api/dev/next", headers=key, json={"email": player["email"], "next": "setPassword"})
        assert setup.json() == {"data": {"ok": True, "next": "setPassword"}}


async def test_dev_refreshes_counts(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    player = await world.player()
    key = {"X-Vamo-Dev-Key": "test"}
    async with await _client() as api:
        assert (await api.post("/api/dev/refreshes", headers=key, json={"email": player["email"]})).json() == {"data": {"count": 0}}
        assert (await api.post("/api/dev/refreshes", content="{oops", headers={**key, "Content-Type": "application/json"})).status_code == 400
        await db.db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 3)", [f"dev-refresh:{player['userId']}"])
        assert (await api.post("/api/dev/refreshes", headers=key, json={"email": player["email"]})).json() == {"data": {"count": 3}}


async def test_dev_requests_counts_recent_calls(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    player = await world.player()
    key = {"X-Vamo-Dev-Key": "test"}
    async with await _client() as api:
        assert (await api.post("/api/dev/requests", headers=key, json={"email": player["email"], "seconds": 60})).json() == {"data": {"count": 0}}
        assert (await api.post("/api/dev/requests", content="{oops", headers={**key, "Content-Type": "application/json"})).status_code == 400
        assert (await api.post("/api/dev/requests", headers=key, json={"email": player["email"], "seconds": 0})).status_code == 400
        assert (await api.post("/api/dev/requests", headers=key, json={"seconds": 60})).status_code == 400
