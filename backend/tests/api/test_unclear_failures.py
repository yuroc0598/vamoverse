from collections.abc import Awaitable, Callable
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db, settings
from app.core.db import tx
from app.domains.coaches.service import courts
from tests import world
from tests.api.people import on_the_phone, refusal

COURTS = "/v1/coach/courts"
CENTER = {"name": "Center"}


async def _coach() -> dict[str, str]:
    return {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}


async def _saved() -> int:
    return len(await db.db.query("SELECT 1 FROM courts"))


def _instead(monkeypatch: pytest.MonkeyPatch, do: Callable[..., Awaitable[Any]]) -> None:
    monkeypatch.setattr(courts, "add_court", do)


async def test_a_failure_that_saved_nothing_can_be_sent_again_with_the_same_key(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def crash(*_: object) -> None:
        async with tx() as t:
            await t.query("DELETE FROM courts")
            raise RuntimeError("the database went away")

    coach = await _coach()
    _instead(monkeypatch, crash)
    assert refusal(await api.post(COURTS, headers=coach, json=CENTER)) == (500, "internal", None)
    monkeypatch.undo()
    assert (await api.post(COURTS, headers=coach, json=CENTER)).status_code == 201
    assert await _saved() == 1


@pytest.mark.parametrize("in_transaction", [False, True])
async def test_a_failure_after_saving_is_never_repeated_by_itself(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, in_transaction: bool) -> None:
    add = courts.add_court

    async def saved_then_crashed(handle: db.Db, *rest: Any) -> None:
        if in_transaction:
            async with tx() as t:
                await add(t, *rest)
        else:
            await add(handle, *rest)
        raise RuntimeError("the connection broke")

    coach = await _coach()
    _instead(monkeypatch, saved_then_crashed)
    first = await api.post(COURTS, headers=coach, json=CENTER)
    assert refusal(first) == (500, "internal", "outcome_unknown")
    assert first.json()["error"]["message"] == "We can’t tell if this went through. Check before you try again."
    monkeypatch.undo()
    assert refusal(await api.post(COURTS, headers=coach, json=CENTER)) == (409, "conflict", "outcome_unknown")
    assert await _saved() == 1
    assert (await api.post(COURTS, headers={**coach, "Idempotency-Key": uuid4().hex}, json=CENTER)).status_code == 201
    assert await _saved() == 2


async def test_a_refusal_in_between_does_not_hide_the_first_answer(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    first = await api.post(COURTS, headers=coach, json=CENTER)
    await db.db.query("UPDATE rate_limits SET count = 500 WHERE key LIKE 'cmd:%'")
    assert refusal(await api.post(COURTS, headers=coach, json=CENTER))[:2] == (429, "rate_limited")
    await db.db.query("DELETE FROM rate_limits")
    again = await api.post(COURTS, headers=coach, json=CENTER)
    assert (again.status_code, again.json(), again.headers["idempotency-replayed"]) == (201, first.json(), "true")
    assert await _saved() == 1


@pytest.mark.parametrize("production", [False, True])
async def test_only_declared_answers_leave(
    api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], production: bool
) -> None:
    add = courts.add_court

    async def without_its_id(*given: Any) -> dict[str, Any]:
        return {**await add(*given), "id": None, "name": "private words"}

    async def unknown_field(*_: object, **__: object) -> list[dict[str, Any]]:
        return [{**row, "secret": "private words"} for row in await list_courts(*_, **__)]

    async def renamed(*_: object, **__: object) -> list[dict[str, str]]:
        return [{"title": "private words"}]

    list_courts, coach = courts.list_courts, await _coach()
    monkeypatch.setattr(settings, "is_production", lambda: production)
    _instead(monkeypatch, without_its_id)
    assert refusal(await api.post(COURTS, headers=coach, json=CENTER)) == (500, "internal", "outcome_unknown")
    assert refusal(await api.post(COURTS, headers=coach, json=CENTER)) == (409, "conflict", "outcome_unknown")
    monkeypatch.setattr(courts, "list_courts", renamed)
    assert refusal(await api.get(COURTS, headers=coach)) == (500, "internal", None)
    logged = capsys.readouterr()
    assert "addCourt did not answer as declared: id string_type" in logged.out + logged.err
    assert "private words" not in logged.out + logged.err
    monkeypatch.setattr(courts, "list_courts", unknown_field)
    [court] = (await api.get(COURTS, headers=coach)).json()["items"]
    assert (court["name"], "secret" in court) == ("Center", False)
