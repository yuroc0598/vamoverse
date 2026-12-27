import sys
from types import ModuleType
from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import request_offers
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _class(api: httpx.AsyncClient) -> tuple[str, dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="juniors", startTime="18:00")
    await db.db.query("UPDATE offerings SET level_system = 'utr', level_min = 3, level_max = 6 WHERE id = $1", [lesson["offering"]["id"]])
    await db.db.query("UPDATE players SET utr_singles = 9 WHERE id = $1", [junior["id"]])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return rows[0]["id"], await on_the_phone(parent), junior["id"], parent["userId"]


async def _ask(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, kid: str, extra: dict | None = None) -> httpx.Response:
    return await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "requestPlayerIds": [kid], "method": "cash", **(extra or {})},
    )


async def test_reask_supersedes_and_links(api: httpx.AsyncClient) -> None:
    session_id, mine, kid, _ = await _class(api)
    quote = await api.get(f"/v1/sessions/{session_id}/join-quote", headers=mine, params={"playerId": kid})
    assert quote.status_code == 200, quote.text[:200]
    version = quote.json()["version"]
    first = await _ask(api, mine, session_id, kid, {"version": version})
    assert first.status_code == 201, first.text[:300]
    old_id = first.json()["requested"][0]["id"]
    second = await _ask(api, mine, session_id, kid, {"version": version, "supersedesRequestId": old_id})
    assert second.status_code == 201, second.text[:300]
    new_id = second.json()["requested"][0]["id"]
    [old] = await db.db.query("SELECT status, request_end_reason AS ended FROM bookings WHERE id = $1", [old_id])
    assert (old["status"], old["ended"]) == ("superseded", "changed")
    [new] = await db.db.query("SELECT request_supersedes_id AS supersedes FROM bookings WHERE id = $1", [new_id])
    assert new["supersedes"] == old_id


async def test_stale_ask_version_is_refused_with_fresh_quote(api: httpx.AsyncClient) -> None:
    session_id, mine, kid, _ = await _class(api)
    quote = await api.get(f"/v1/sessions/{session_id}/join-quote", headers=mine, params={"playerId": kid})
    version = quote.json()["version"]
    await db.db.query("UPDATE sessions SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' WHERE id = $1", [session_id])
    refused = await _ask(api, mine, session_id, kid, {"version": version})
    assert refused.status_code == 409, refused.text[:300]
    details = refused.json()["error"]["details"]
    assert details["reason"] == "time_changed"
    assert details["quote"]["version"] != version


async def test_requested_rows_snapshot_on_first_ask_and_reask(api: httpx.AsyncClient, monkeypatch: Any) -> None:
    seen: list[str] = []

    async def fake_snapshot(t: Any, booking_id: str) -> None:
        seen.append(booking_id)

    monkeypatch.setattr(request_offers, "snapshot_request", fake_snapshot, raising=False)
    session_id, mine, kid, _ = await _class(api)
    quote = await api.get(f"/v1/sessions/{session_id}/join-quote", headers=mine, params={"playerId": kid})
    version = quote.json()["version"]
    first = await _ask(api, mine, session_id, kid, {"version": version})
    assert first.status_code == 201, first.text[:300]
    old_id = first.json()["requested"][0]["id"]
    second = await _ask(api, mine, session_id, kid, {"version": version, "supersedesRequestId": old_id})
    assert second.status_code == 201, second.text[:300]
    assert seen == [old_id, second.json()["requested"][0]["id"]]


async def test_requested_rows_announce_chat_join_on_first_ask_and_reask(api: httpx.AsyncClient, monkeypatch: Any) -> None:
    seen: list[str] = []

    async def fake_post_join(t: Any, request_id: str) -> None:
        seen.append(request_id)

    stub = ModuleType("app.domains.chat.service.joins")
    stub.post_join = fake_post_join  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "app.domains.chat.service.joins", stub)
    session_id, mine, kid, _ = await _class(api)
    quote = await api.get(f"/v1/sessions/{session_id}/join-quote", headers=mine, params={"playerId": kid})
    version = quote.json()["version"]
    first = await _ask(api, mine, session_id, kid, {"version": version})
    assert first.status_code == 201, first.text[:300]
    old_id = first.json()["requested"][0]["id"]
    second = await _ask(api, mine, session_id, kid, {"version": version, "supersedesRequestId": old_id})
    assert second.status_code == 201, second.text[:300]
    assert seen == [old_id, second.json()["requested"][0]["id"]]
