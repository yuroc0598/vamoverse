from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _setup(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Ask")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    return teacher, maya, me, await on_the_phone(maya)


async def _ask(api: httpx.AsyncClient, mine: dict, teacher: dict, me: dict) -> str:
    asked = await api.post(
        "/v1/lesson-requests",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"coachProviderId": teacher["providerId"], "playerId": me["id"], "kind": "private"},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["requestId"]


async def _keys(request_id: str) -> list[tuple]:
    rows = await db.db.query(
        "SELECT event_key, audience FROM messages WHERE event_key LIKE $1 ORDER BY event_key, audience", [f"lesson_request:{request_id}:%"]
    )
    return [(r["event_key"], r["audience"]) for r in rows]


async def test_request_lifecycle_posts_chat_lines(api: httpx.AsyncClient) -> None:
    teacher, _, me, mine = await _setup(api)
    coach = await on_the_phone(teacher)
    first = await _ask(api, mine, teacher, me)
    assert [k for k, _ in await _keys(first)] == [f"lesson_request:{first}:ask"] * 2
    card = await api.get(f"/v1/coach/lesson-requests/{first}", headers=coach)
    waited = await api.post(
        f"/v1/coach/lesson-requests/{first}/add-to-waitlist", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"version": card.json()["version"]}
    )
    assert waited.status_code == 200, waited.text[:200]
    assert sorted(k for k, _ in await _keys(first)) == sorted([f"lesson_request:{first}:ask"] * 2 + [f"lesson_request:{first}:waitlisted"] * 2)
    removed = await api.post(
        f"/v1/coach/lesson-requests/{first}/remove", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"version": waited.json()["version"]}
    )
    assert removed.status_code == 200, removed.text[:200]
    second = await _ask(api, mine, teacher, me)
    card2 = await api.get(f"/v1/coach/lesson-requests/{second}", headers=coach)
    declined = await api.post(
        f"/v1/coach/lesson-requests/{second}/decline", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"version": card2.json()["version"]}
    )
    assert declined.status_code == 200, declined.text[:200]
    assert sorted(k for k, _ in await _keys(second)) == sorted([f"lesson_request:{second}:ask"] * 2 + [f"lesson_request:{second}:declined"] * 2)
    third = await _ask(api, mine, teacher, me)
    mine_card = await api.get(f"/v1/lesson-requests/{third}", headers=mine)
    back = await api.post(
        f"/v1/lesson-requests/{third}/take-back", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": mine_card.json()["version"]}
    )
    assert back.status_code == 200, back.text[:200]
    assert sorted(k for k, _ in await _keys(third)) == sorted([f"lesson_request:{third}:ask"] * 2 + [f"lesson_request:{third}:withdrawn"] * 2)
