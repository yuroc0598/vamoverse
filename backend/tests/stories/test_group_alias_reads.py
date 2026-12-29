import asyncio

import httpx

from app.core import db
from app.domains.chat.service.adult_group_ref import member_ref
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    olive = await world.player("Olive Quinn")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", repeatWeekdays=[3], endDate=world.in_days(30))
    session_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]]))[0]["id"]
    for who in (maya, sam, olive):
        await world.booked(who, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert opened.status_code in (200, 201), opened.text[:200]
    thread_id = opened.json()["threadId"]
    await db.db.query("UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1", [thread_id])
    return {"coach": coach, "maya": maya, "thread_id": thread_id}


async def _aliases(thread_id: str) -> list:
    return await db.db.query(
        "SELECT user_id AS u, alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id",
        [thread_id],
    )


async def test_actions_succeed_with_unset_aliases_and_reads_materialise_distinct_ones(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["coach"])
    assert (await api.post(f"/v1/threads/{w['thread_id']}/announcements", headers=coach, json={"body": "Bring water."})).status_code in (200, 201)
    made = await api.post(f"/v1/threads/{w['thread_id']}/messages", headers=coach, json={"body": "See you."})
    pinned = await api.post(f"/v1/threads/{w['thread_id']}/pinned-messages", headers=coach, json={"messageId": made.json()["id"]})
    assert pinned.status_code in (200, 201)
    assert (await api.request("DELETE", f"/v1/threads/{w['thread_id']}/pinned-messages/{pinned.json()['pinId']}", headers=coach)).status_code == 200
    seen = await api.get(f"/v1/threads/{w['thread_id']}/members", headers=coach)
    assert seen.status_code == 200, seen.text[:200]
    rows = await _aliases(w["thread_id"])
    assert all(r["alias"] for r in rows)
    assert len({r["alias"] for r in rows}) == len(rows)
    again = await api.get(f"/v1/threads/{w['thread_id']}/members", headers=await on_the_phone(w["maya"]))
    assert again.status_code == 200
    assert await _aliases(w["thread_id"]) == rows


async def test_concurrent_reads_allocate_distinct_aliases_once(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    coach = await on_the_phone(w["coach"])
    maya = await on_the_phone(w["maya"])
    outcomes = await asyncio.gather(
        *[api.get(f"/v1/threads/{w['thread_id']}/members", headers=coach) for _ in range(4)],
        *[api.get(f"/v1/threads/{w['thread_id']}/members", headers=maya) for _ in range(4)],
    )
    assert all(r.status_code == 200 for r in outcomes)
    rows = await _aliases(w["thread_id"])
    assert all(r["alias"] for r in rows)
    assert len({r["alias"] for r in rows}) == len(rows)


async def test_churn_during_reads_never_deadlocks_and_aliases_stay_distinct(api: httpx.AsyncClient) -> None:

    admin = await world.player("Alex Rivera")
    crew = [await world.player(f"Churn {i}") for i in range(1, 5)]
    for person in crew:
        low, high = sorted([admin["userId"], person["userId"]])
        await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    made = await api.post("/v1/threads/groups", headers=keyed(await on_the_phone(admin)), json={"name": "Churn", "userIds": [p["userId"] for p in crew[:3]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = made.json()["threadId"]
    await db.db.query("UPDATE conversation_members SET alias = NULL, alias_noun = NULL WHERE conversation_id = $1", [thread_id])

    members = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin))
    doomed = member_ref(thread_id, admin["userId"], crew[0]["userId"])
    assert any(m["ref"] == doomed for m in members.json()["members"])
    ref = doomed
    outs = await asyncio.gather(
        *[api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin)) for _ in range(3)],
        *[api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(crew[2])) for _ in range(3)],
        api.delete(f"/v1/threads/{thread_id}/members/{ref}", headers=await on_the_phone(admin)),
        api.post(f"/v1/threads/{thread_id}/members", headers=keyed(await on_the_phone(admin)), json={"userIds": [crew[3]["userId"]]}),
        api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(await on_the_phone(crew[1])), json={}),
    )
    assert all(r.status_code in (200, 201, 204) for r in outs)
    settled = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin))
    assert settled.status_code == 200
    rows = await db.db.query("SELECT alias FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL", [thread_id])
    assert rows and all(r["alias"] for r in rows)
    assert len({r["alias"] for r in rows}) == len(rows)
