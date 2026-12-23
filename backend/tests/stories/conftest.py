import os
import re
from collections.abc import AsyncIterator
from itertools import count
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import pytest_asyncio

from app.core import db, settings
from app.main import app as main_app
from tests.coverage import recorded

OTP = "452683"
_numbers = count(3100)
_keyed: list[tuple[re.Pattern, set[str]]] = []


def _keyed_routes() -> list[tuple[re.Pattern, set[str]]]:
    global _keyed
    if not _keyed:
        from app.openapi import document

        for path, item in document()["paths"].items():
            methods = {
                method.upper()
                for method, operation in item.items()
                if any(p.get("name") == "Idempotency-Key" and p.get("required") for p in operation.get("parameters", []))
            }
            if methods:
                _keyed.append((re.compile("^" + re.sub(r"\{[^}]+\}", "[^/]+", path) + "$"), methods))
    return _keyed


def needs_key(method: str, path: str) -> bool:
    return any(method in methods and pattern.match(path) for pattern, methods in _keyed_routes())


class Client(httpx.AsyncClient):
    async def request(self, method: str, url, **kwargs):  # type: ignore[override]
        headers = kwargs.get("headers") or {}
        raw = str(url)
        path = "/" + raw.split("://", 1)[-1].split("/", 1)[-1].split("?", 1)[0] if "://" in raw else raw.split("?", 1)[0]
        if method.upper() in ("POST", "PUT", "PATCH", "DELETE") and "Idempotency-Key" not in headers and needs_key(method.upper(), path):
            kwargs["headers"] = keyed(headers)
        return await super().request(method, url, **kwargs)


def base_env() -> dict[str, str]:
    parts = urlsplit(os.environ["DATABASE_URL"])
    return {
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_OTP_CODE": OTP,
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{parts.hostname}:{parts.port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }


@pytest_asyncio.fixture
async def env(_migrated: None):
    settings.override(base_env())
    try:
        yield
    finally:
        settings.override(None)


@pytest_asyncio.fixture
async def api(env: None, database: db.Db) -> AsyncIterator[httpx.AsyncClient]:
    transport = recorded(httpx.ASGITransport(app=main_app, raise_app_exceptions=False))
    async with Client(transport=transport, base_url="http://api.test") as client:
        yield client


def fresh_phone() -> str:
    return f"+1415555{next(_numbers):04}"


def keyed(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


def authed(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


async def signup(api: httpx.AsyncClient, phone: str, name: str) -> str:
    sent = await api.post("/v1/auth/codes", json={"phone": phone, "intent": "signUp"})
    assert sent.status_code in (200, 201), sent.text[:200]
    proven = await api.post("/v1/auth/codes/verify", json={"phone": phone, "code": OTP, "intent": "signUp"})
    assert proven.status_code in (200, 201), proven.text[:200]
    done = await api.post(
        "/v1/auth/sign-up",
        json={"completionToken": proven.json()["completionToken"], "displayName": name, "password": "secret-pw-1"},
    )
    assert done.status_code in (200, 201), done.text[:200]
    return done.json()["session"]["token"]


async def onboard_player(api: httpx.AsyncClient, token: str, name: str, tier: str = "intermediate") -> dict[str, str]:
    headers = authed(token)
    done = await api.post(
        "/v1/me/onboarding",
        headers=headers,
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": tier}},
    )
    assert done.status_code in (200, 201), done.text[:200]
    return headers


async def onboard_coach(api: httpx.AsyncClient, token: str, name: str) -> dict[str, str]:
    headers = authed(token)
    done = await api.post(
        "/v1/me/onboarding",
        headers=headers,
        json={"displayName": name, "adult": True, "offersCoaching": True, "offersHitting": False, "playsTennis": False},
    )
    assert done.status_code in (200, 201), done.text[:200]
    return headers


def business_at(iso: str) -> None:
    settings.override({**settings.environment(), "VAMO_FIXTURE_BUSINESS_NOW": iso})
