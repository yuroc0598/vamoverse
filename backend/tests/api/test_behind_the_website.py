import asyncio
import hashlib
import hmac

import httpx
import pytest
from fastapi import FastAPI, Request, Response

from app.api.http import is_same_origin, request_ip
from app.core import background, settings


def _signed(visitor: str, secret: str = "between-us") -> str:
    return f"{visitor} {hmac.new(secret.encode(), visitor.encode(), hashlib.sha256).hexdigest()}"


def _request(**headers: str) -> Request:
    given = {"host": "api.example.com", "x-forwarded-for": "10.0.0.1", "origin": "https://vamoverse.app", **headers}
    return Request({"type": "http", "headers": [(name.replace("_", "-").encode(), value.encode()) for name, value in given.items()]})


@pytest.fixture(autouse=True)
def _secret():
    settings.override({"INTERNAL_SECRET": "between-us"})
    yield
    settings.override(None)


def test_the_website_says_who_is_visiting() -> None:
    request = _request(x_vamo_visitor=_signed("203.0.113.9 vamoverse.app"))
    assert request_ip(request) == "203.0.113.9"
    assert is_same_origin(request)


async def test_health_says_whether_the_website_is_connected(api: httpx.AsyncClient) -> None:
    assert (await api.get("/api/health")).json() == {"ok": True, "throughWebsite": False}
    for secret, connected in (("between-us", True), ("another secret", False)):
        told = await api.get("/api/health", headers={"X-Vamo-Visitor": _signed("203.0.113.9 vamoverse.app", secret)})
        assert told.json() == {"ok": True, "throughWebsite": connected}


def test_the_address_of_the_app_is_ours_even_when_nobody_says_who_is_visiting() -> None:
    settings.override({"INTERNAL_SECRET": "between-us", "APP_URL": "https://vamoverse.app"})
    assert is_same_origin(_request())
    assert not is_same_origin(_request(origin="https://evil.example"))


async def test_assistants_are_sent_to_the_app_and_not_to_this_server(api: httpx.AsyncClient) -> None:
    settings.override({"INTERNAL_SECRET": "between-us", "APP_URL": "https://vamoverse.app"})
    told = (await api.get("/.well-known/oauth-protected-resource/api/mcp")).json()
    assert told["resource"] == "https://vamoverse.app/api/mcp"
    refused = await api.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert refused.status_code == 401
    assert 'resource_metadata="https://vamoverse.app/.well-known/oauth-protected-resource/api/mcp"' in refused.headers["www-authenticate"]


def test_nobody_else_can_say_who_is_visiting() -> None:
    for forged in ("203.0.113.9 vamoverse.app", _signed("203.0.113.9 vamoverse.app", "a guess"), f"{_signed('203.0.113.9 vamoverse.app')}0"):
        request = _request(x_vamo_visitor=forged)
        assert request_ip(request) == "10.0.0.1"
        assert not is_same_origin(request)


async def test_later_work_starts_after_the_answer_and_ends_before_the_request() -> None:
    app, seen = FastAPI(), []
    app.add_middleware(background.AfterResponse)

    @app.get("/")
    async def answer() -> Response:
        async def deliver() -> None:
            await asyncio.sleep(0.01)
            seen.append("delivered")

        background.after("deliver", deliver())
        seen.append("answered")
        return Response("ok")

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client:
        assert (await client.get("/")).text == "ok"
    assert seen == ["answered", "delivered"]
