import httpx
import pytest

from app.core import db
from tests.stories.people import player


async def incoming_ids(api: httpx.AsyncClient, headers: dict) -> list[str]:
    listed = await api.get("/v1/connection-requests", headers=headers)
    assert listed.status_code == 200, listed.text[:200]
    return [r["requestId"] for r in listed.json()["incoming"]]


async def test_request_expiry_follows_business_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    lee, lee_headers = await player("Lee Park")
    alex, alex_headers = await player("Alex Rivera")
    await db.db.query(
        "INSERT INTO connection_requests (id, from_user_id, to_user_id, note, created_at) VALUES ('crq_fixture1', $1, $2, 'Hi Alex!', $3)",
        [lee["userId"], alex["userId"], "2026-11-05T12:00:00.000Z"],
    )
    assert lee_headers is not None
    assert await incoming_ids(api, alex_headers) == []
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", "2026-12-01T00:25:00.000Z")
    assert await incoming_ids(api, alex_headers) == ["crq_fixture1"]
