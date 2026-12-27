from __future__ import annotations

import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import httpx
import pytest
import pytest_asyncio

from app.core import db, settings
from app.main import app
from tests.api.people import HERE
from tests.coverage import recorded

DOUBLE = Path(__file__).resolve().parents[3] / "scripts" / "calendar-double" / "double.py"

KEYS = {
    "GOOGLE_CALENDAR_CLIENT_ID": "test-google-id",
    "GOOGLE_CALENDAR_CLIENT_SECRET": "test-google-secret",
    "MICROSOFT_CALENDAR_CLIENT_ID": "test-ms-id",
    "MICROSOFT_CALENDAR_CLIENT_SECRET": "test-ms-secret",
}


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def post_json(url: str, path: str, payload: str = "{}") -> int:
    request = urllib.request.Request(url + path, data=payload.encode(), method="POST")
    try:
        with urllib.request.urlopen(request, timeout=10) as answered:
            return int(answered.status)
    except urllib.error.HTTPError as failed:
        return int(failed.code)


@pytest.fixture(scope="session")
def _double_proc():
    port = free_port()
    proc = subprocess.Popen([sys.executable, str(DOUBLE), f"--port={port}"])
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            urllib.request.urlopen(url + "/calls", timeout=2).read()
            break
        except Exception:
            time.sleep(0.1)
    else:
        proc.terminate()
        raise RuntimeError("the double did not start")
    yield url
    proc.terminate()


@pytest.fixture
def double(_double_proc: str) -> str:
    assert post_json(_double_proc, "/admin/reset") == 200
    settings.override({**KEYS, "CALENDAR_DOUBLE_URL": _double_proc})
    return _double_proc


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client
