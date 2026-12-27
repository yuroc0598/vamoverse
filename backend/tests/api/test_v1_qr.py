from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.api import route
from app.core import db
from app.domains.connections.service import qr
from tests import world
from tests.api.people import on_the_phone, on_this_page, refusal


async def _ask(api: httpx.AsyncClient, headers: dict[str, str], code: str, key: str = "") -> list[httpx.Response]:
    return [
        await api.get("/v1/qr", headers=headers),
        await api.post("/v1/qr/resolve", headers=headers, json={"code": code}),
        await api.post("/v1/qr/connect", headers={**headers, "Idempotency-Key": key or uuid4().hex}, json={"code": code}),
    ]


@pytest.fixture
def deliveries(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    started: list[str] = []

    async def deliver(_: object) -> None:
        started.append("deliver")

    monkeypatch.setattr(route, "deliver_pending", deliver)
    return started


async def test_a_page_of_another_sign_in_cannot_use_qr(api: httpx.AsyncClient, deliveries: list[str]) -> None:
    owner = await world.player("Olga Owner")
    first = await on_this_page(await world.player("Ana First"))
    second = await on_this_page(await world.player("Ben Second"))
    code = (await api.get("/v1/qr", headers=await on_the_phone(owner))).json()["code"]
    assert [answer.status_code for answer in await _ask(api, first, code, "first-wish")] == [200, 200, 201]
    stale = {**second, "X-Page-Session": first["X-Page-Session"]}
    nobody = {name: value for name, value in second.items() if name != "X-Page-Session"}
    for wrong in (stale, nobody):
        assert [refusal(answer) for answer in await _ask(api, wrong, code, "first-wish")] == [(401, "unauthorized", "session_changed")] * 3
    assert len(await db.db.query("SELECT 1 FROM follows")) == 1
    assert deliveries == ["deliver"]


async def test_qr_starts_a_delivery_only_when_a_request_was_sent(api: httpx.AsyncClient, deliveries: list[str]) -> None:
    owner, scanner = await world.player("Olga Owner"), await on_the_phone(await world.player("Ana Scanner"))
    code = (await api.get("/v1/qr", headers=await on_the_phone(owner))).json()["code"]
    assert [answer.json().get("available") for answer in await _ask(api, scanner, "bogus")][1:] == [False, False]
    assert deliveries == []
    joined = (await _ask(api, scanner, code))[2].json()
    assert (joined["state"], joined["following"], joined["connected"]) == ("sent", True, False)
    assert joined["userId"] == owner["userId"]
    assert deliveries == ["deliver"]
    assert (await _ask(api, scanner, code))[2].json()["state"] == "sent"


async def test_qr_resolve_shows_user_and_follow_state(api: httpx.AsyncClient) -> None:
    owner = await world.player("Olga Owner")
    scanner = await on_the_phone(await world.player("Ana Scanner"))
    code = (await api.get("/v1/qr", headers=await on_the_phone(owner))).json()["code"]
    seen = (await api.post("/v1/qr/resolve", headers=scanner, json={"code": code})).json()
    assert seen["available"] is True
    assert seen["userId"] == owner["userId"]
    assert seen["follow"] == {"following": False, "followedBy": False, "connected": False}
    assert (await api.post("/v1/qr/resolve", headers=scanner, json={"code": "bogus"})).json() == {"available": False}


async def test_a_failure_of_qr_or_a_calendar_link_is_not_described_in_the_log(
    api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def fail(*_: Any) -> None:
        raise RuntimeError("private words")

    person = await on_the_phone(await world.player())
    monkeypatch.setattr(qr, "mine_qr", fail)
    monkeypatch.setattr("app.domains.calendar.service.provider_feed.provider_feed_status", fail)
    capsys.readouterr()
    for path, event in (("/v1/qr", None), ("/v1/calendar/feeds", "calendar.provider_feed_command_failed")):
        answer = await api.get(path, headers=person)
        assert (answer.status_code, answer.json()["error"]["message"]) == (500, "Something went wrong. Please try again.")
        logged = "".join(capsys.readouterr())
        assert "private words" not in logged
        assert (event in logged) if event else ("request.failed" not in logged)
