import importlib

import httpx
import pytest

from app.core import db
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


class PlantTx:
    def __init__(self, real_tx, plant):
        self._real_tx = real_tx
        self._plant = plant

    async def __aenter__(self):
        await self._plant()
        self._inner = self._real_tx()
        return await self._inner.__aenter__()

    async def __aexit__(self, *args):
        return await self._inner.__aexit__(*args)


def plant_before_tx(monkeypatch, module: str, plant):

    namespace = importlib.import_module(module)
    real_tx = namespace.tx
    monkeypatch.setattr(namespace, "tx", lambda: PlantTx(real_tx, plant))


async def user_block(blocker: str, blocked: str) -> None:
    await db.db.query(
        "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [blocker, blocked],
    )


async def nothing_written() -> None:
    assert await db.db.query("SELECT from_user_id AS sender FROM connection_requests") == []
    assert await db.db.query("SELECT kind FROM notifications WHERE kind = 'connection.request'") == []


async def pair(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict]:
    sender, sender_headers = await player("Maya Chen")
    target, target_headers = await player("Dana Cole")
    return sender, sender_headers, target, target_headers


async def test_block_before_insert_is_honored(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    sender, sender_headers, target, _ = await pair(api)
    plant_before_tx(
        monkeypatch,
        "app.domains.connections.service.connections",
        lambda: user_block(sender["userId"], target["userId"]),
    )
    refused = await api.post("/v1/connection-requests", headers=keyed(sender_headers), json={"userId": target["userId"]})
    assert refused.status_code == 404, refused.text[:200]
    await nothing_written()


async def test_target_block_before_insert_is_honored(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    sender, sender_headers, target, _ = await pair(api)
    plant_before_tx(
        monkeypatch,
        "app.domains.connections.service.connections",
        lambda: user_block(target["userId"], sender["userId"]),
    )
    refused = await api.post("/v1/connection-requests", headers=keyed(sender_headers), json={"userId": target["userId"]})
    assert refused.status_code == 404, refused.text[:200]
    await nothing_written()


async def test_provider_block_before_insert_is_honored(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    teacher, _ = await coach("Alex Rivera")
    sender, sender_headers = await player("Maya Chen")

    async def plant() -> None:
        await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], sender["userId"]])

    plant_before_tx(monkeypatch, "app.domains.connections.service.connections", plant)
    refused = await api.post("/v1/connection-requests", headers=keyed(sender_headers), json={"userId": teacher["userId"]})
    assert refused.status_code == 404, refused.text[:200]
    await nothing_written()


async def qr_pair(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str]:

    owner, _ = await player("Adult Sharer")
    scanner, scanner_headers = await player("Adult Scanner")
    shared = await api.get("/v1/qr", headers=await on_the_phone(owner))
    assert shared.json()["eligible"] is True, shared.text[:200]
    return owner, scanner, scanner_headers, shared.json()["code"]


async def test_qr_block_before_insert_is_honored(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    owner, scanner, scanner_headers, code = await qr_pair(api)
    plant_before_tx(monkeypatch, "app.domains.connections.service.qr", lambda: user_block(scanner["userId"], owner["userId"]))
    refused = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": code})
    assert refused.json() == {"available": False}
    await nothing_written()


async def test_qr_owner_block_before_insert_is_honored(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    owner, scanner, scanner_headers, code = await qr_pair(api)
    plant_before_tx(monkeypatch, "app.domains.connections.service.qr", lambda: user_block(owner["userId"], scanner["userId"]))
    refused = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": code})
    assert refused.json() == {"available": False}
    await nothing_written()


async def test_qr_repeated_connects_dedupe(api: httpx.AsyncClient, database: db.Db) -> None:
    owner, scanner, scanner_headers, code = await qr_pair(api)
    first = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": code})
    assert first.json() == {"state": "sent", "connected": False, "following": True, "userId": owner["userId"]}
    second = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": code})
    assert second.json() == {"state": "sent", "connected": False, "following": True, "userId": owner["userId"]}
    assert await db.db.query("SELECT follower_user_id AS follower, followed_user_id AS followed, source FROM follows") == [
        {"follower": scanner["userId"], "followed": owner["userId"], "source": "qr"}
    ]
    assert await db.db.query("SELECT from_user_id AS sender FROM connection_requests") == []
    assert len(await db.db.query("SELECT kind FROM notifications WHERE kind = 'follow.new'")) == 1


async def test_qr_block_refusal_matches_bad_code_without_rate_limit(api: httpx.AsyncClient, database: db.Db) -> None:
    owner, scanner, scanner_headers, code = await qr_pair(api)
    await user_block(owner["userId"], scanner["userId"])
    blocked = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": code})
    bad = await api.post("/v1/qr/connect", headers=keyed(scanner_headers), json={"code": "nope"})
    assert blocked.json() == bad.json()
    assert await db.db.query("SELECT 1 FROM rate_limits WHERE key LIKE 'connections.request:%'") == []


async def test_they_asked_race_is_refused(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    sender, sender_headers, target, _ = await pair(api)

    async def plant() -> None:
        await db.db.query(
            "INSERT INTO connection_requests (id, from_user_id, to_user_id, note) VALUES ('crq_race_in', $1, $2, NULL)",
            [target["userId"], sender["userId"]],
        )

    plant_before_tx(monkeypatch, "app.domains.connections.service.connections", plant)
    refused = await api.post("/v1/connection-requests", headers=keyed(sender_headers), json={"userId": target["userId"]})
    assert refused.status_code == 409, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "they_asked"


async def test_duplicate_race_returns_the_live_request(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    sender, sender_headers, target, _ = await pair(api)

    async def plant() -> None:
        await db.db.query(
            "INSERT INTO connection_requests (id, from_user_id, to_user_id, note) VALUES ('crq_race_out', $1, $2, NULL)",
            [sender["userId"], target["userId"]],
        )

    plant_before_tx(monkeypatch, "app.domains.connections.service.connections", plant)
    repeat = await api.post("/v1/connection-requests", headers=keyed(sender_headers), json={"userId": target["userId"]})
    assert repeat.status_code == 201, repeat.text[:300]
    assert repeat.json() == {"requestId": "crq_race_out", "state": "sent"}
