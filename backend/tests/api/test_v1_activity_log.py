import json
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.core.activity import sink
from app.domains.connections.service.connections import connect_client
from tests import world
from tests.api.people import on_the_phone


@pytest.fixture(autouse=True)
def _into_the_table(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    sink._rows.clear()


async def _rows() -> list[Any]:
    await sink.flush_activity()
    return await db.db.query("SELECT kind, name, user_id, props FROM activity_log ORDER BY id")


async def test_a_message_and_a_search_leave_an_event_without_their_words(api: httpx.AsyncClient) -> None:
    coach, maya = await world.coach(), await world.player("Maya Chen")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    assert coach["providerId"]
    await connect_client(db.db, coach["providerId"], mine["id"], "booking")
    phone = await on_the_phone(maya)
    opened = await api.post("/v1/threads", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"providerId": coach["providerId"]})
    said = await api.post(
        f"/v1/threads/{opened.json()['threadId']}/messages", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"body": "See you at the lake"}
    )
    assert said.status_code == 201, said.text[:300]
    assert (await api.get("/v1/search", headers=phone, params=[("q", "lake"), ("what", "group"), ("what", "camp")])).status_code == 200
    left = {row["name"]: row for row in await _rows() if row["kind"] == "event"}
    assert {name: row["user_id"] for name, row in left.items()} == dict.fromkeys(("chat.opened", "message.sent", "search.find"), maya["userId"])
    assert left["message.sent"]["props"]["threadId"] == opened.json()["threadId"]
    assert (left["search.find"]["props"]["what"], left["search.find"]["props"]["queryLength"]) == (["group", "camp"], 4)
    assert "lake" not in json.dumps([row["props"] for row in left.values()])


async def test_a_removed_child_leaves_no_trace(api: httpx.AsyncClient) -> None:
    dave = await world.player("Dave Kim")
    phone = await on_the_phone(dave)

    async def add(name: str) -> str:
        wish = {"displayName": name, "birthDate": f"{world.current_year() - 10}-04-02", "guardianConsent": True, "level": {"tier": "green_ball"}}
        return (await api.post("/v1/players", headers={**phone, "Idempotency-Key": uuid4().hex}, json=wish)).json()["id"]

    noah, leo = await add("Noah Kim"), await add("Leo Kim")
    assert (await api.delete(f"/v1/players/{noah}", headers=phone)).status_code == 204
    left = await _rows()
    assert [row["name"] for row in left if row["kind"] == "event"] == ["junior.added"]
    assert noah not in json.dumps([row["props"] for row in left]) and leo in json.dumps([row["props"] for row in left])
    assert ("v1.removeJunior", dave["userId"]) in [(row["name"], row["user_id"]) for row in left]
