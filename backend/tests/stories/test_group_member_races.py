import asyncio
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal


async def _person(name: str) -> dict:
    return await world.player(name)


async def _connected(a: dict, b: dict) -> None:
    low, high = sorted([a["userId"], b["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


async def _group(api: httpx.AsyncClient, admin: dict, others: list, name: str = "Crew") -> str:
    for other in others:
        await _connected(admin, other)
    made = await api.post(
        "/v1/threads/groups",
        headers={**(await on_the_phone(admin)), "Idempotency-Key": uuid4().hex},
        json={"name": name, "userIds": [o["userId"] for o in others]},
    )
    assert made.status_code == 201, made.text[:200]
    return made.json()["threadId"]


async def _delete(api: httpx.AsyncClient, person: dict) -> httpx.Response:
    return await delete_account(api, await on_the_phone(person))


async def _violations() -> list:
    orphan_members = await db.db.query("SELECT conversation_id FROM conversation_members m LEFT JOIN users u ON u.id = m.user_id WHERE u.id IS NULL LIMIT 5")
    return [dict(r) for r in orphan_members]


async def test_admin_leave_racing_successor_deletion_keeps_invariants(api: httpx.AsyncClient) -> None:
    for round in range(4):
        admin = await _person(f"Admin {round} Rivera")
        mate = await _person(f"Mate {round} Kim")
        thread_id = await _group(api, admin, [mate])
        await db.db.query(
            "UPDATE conversation_members SET member_since = now() - interval '1 day' WHERE conversation_id = $1 AND user_id = $2",
            [thread_id, mate["userId"]],
        )
        first = api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(admin), json={})
        second = _delete(api, mate)
        jobs = [first, second] if round % 2 == 0 else [second, first]
        settled = await asyncio.gather(*jobs, return_exceptions=True)
        assert all(not isinstance(out, Exception) for out in settled)
        assert await _violations() == []


async def test_leave_add_create_racing_deletion(api: httpx.AsyncClient) -> None:
    admin = await _person("Pair Admin Rivera")
    mate = await _person("Pair Mate Kim")
    thread_id = await _group(api, admin, [mate], name="Pair")
    both = await asyncio.gather(
        api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(admin), json={}),
        api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(mate), json={}),
        return_exceptions=True,
    )
    assert all(not isinstance(out, Exception) for out in both)
    assert await _violations() == []
    host = await _person("Add Host Rivera")
    keeper = await _person("Add Keeper Kim")
    host_thread = await _group(api, host, [keeper], name="Add")
    target = await _person("Race Target Kim")
    await _connected(host, target)
    racing = await asyncio.gather(
        api.post(
            f"/v1/threads/{host_thread}/members",
            headers={**(await on_the_phone(host)), "Idempotency-Key": uuid4().hex},
            json={"userIds": [target["userId"]]},
        ),
        _delete(api, target),
        return_exceptions=True,
    )
    for out in racing:
        if isinstance(out, Exception):
            raise out
        if out.status_code not in (200, 201, 204):
            assert refusal(out)[0] == 404, out.text[:200]
    assert await _violations() == []
    creator = await _person("Race Creator Rivera")
    friend_a = await _person("Race Friend A Kim")
    friend_b = await _person("Race Friend B Okafor")
    await _connected(creator, friend_a)
    await _connected(creator, friend_b)
    creating = await asyncio.gather(
        api.post(
            "/v1/threads/groups",
            headers={**(await on_the_phone(creator)), "Idempotency-Key": uuid4().hex},
            json={"name": "Race", "userIds": [friend_a["userId"], friend_b["userId"]]},
        ),
        _delete(api, friend_a),
        return_exceptions=True,
    )
    for out in creating:
        if isinstance(out, Exception):
            raise out
        if out.status_code not in (200, 201):
            assert refusal(out)[0] in (404, 403, 401), out.text[:200]
    assert await _violations() == []
