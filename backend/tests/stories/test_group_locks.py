import asyncio
import time
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.chat.repo.adult_group_lifecycle import STRIPE_CLASS
from app.domains.chat.service.adult_group_lifecycle import stripes_of
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.two_at_once import Held, waits_for_a_lock


async def _connect(a: str, b: str) -> None:
    low, high = sorted([a, b])
    await _db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


async def _crew(count: int = 2) -> dict:
    admin = await world.player("Alex Rivera")
    people = [await world.player(f"Friend {i}") for i in range(1, count + 1)]
    for person in people:
        await _connect(admin["userId"], person["userId"])
    return {"admin": admin, "people": people}


async def _make_group(api: httpx.AsyncClient, admin: dict, user_ids: list) -> str:
    made = await api.post("/v1/threads/groups", headers=keyed(await on_the_phone(admin)), json={"name": "Lock group", "userIds": user_ids})
    assert made.status_code == 201, made.text[:200]
    return made.json()["threadId"]


async def _stripes(user_ids: list) -> list:
    return await stripes_of(_db.db, user_ids)


async def _hold_stripe(held: Held, stripe: int, mode: str = "exclusive") -> None:
    name = "pg_advisory_xact_lock_shared" if mode == "shared" else "pg_advisory_xact_lock"
    await (await held.__aenter__()).query(f"SELECT {name}($1::int, $2::int)", [STRIPE_CLASS, stripe])


async def _class_locks() -> list:
    return await _db.db.query(
        "SELECT mode, granted, objid::int AS stripe FROM pg_locks WHERE locktype = 'advisory' AND classid = $1::oid"
        " AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY objid, mode",
        [STRIPE_CLASS],
    )


async def _wait_locks(want: list, limit: float = 5.0) -> bool:
    until = time.monotonic() + limit
    while time.monotonic() < until:
        if await _class_locks() == want:
            return True
        await asyncio.sleep(0.02)
    return False


async def _counts() -> int:
    [row] = await _db.db.query(
        "SELECT (SELECT count(*)::int FROM conversations) + (SELECT count(*)::int FROM conversation_members)"
        " + (SELECT count(*)::int FROM chat_group_requests) AS n"
    )
    return row["n"]


async def _violations() -> list:
    rows = await _db.db.query(
        "SELECT c.id FROM conversations c WHERE c.kind = 'adult_group' AND c.archived_at IS NULL AND NOT EXISTS ("
        " SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL"
        " WHERE m.conversation_id = c.id AND m.user_id = c.owner_user_id AND m.left_at IS NULL)"
        " UNION ALL SELECT c.id FROM conversations c WHERE c.kind = 'adult_group' AND c.archived_at IS NOT NULL"
        " AND (c.owner_user_id IS NOT NULL OR EXISTS (SELECT 1 FROM conversation_members m"
        " WHERE m.conversation_id = c.id AND m.left_at IS NULL))"
        " UNION ALL SELECT m.conversation_id FROM conversation_members m JOIN users u ON u.id = m.user_id"
        " JOIN conversations c ON c.id = m.conversation_id AND c.kind = 'adult_group'"
        " WHERE m.left_at IS NULL AND u.deleted_at IS NOT NULL"
    )
    return [row["id"] for row in rows]


async def _proof(api: httpx.AsyncClient, phone: dict) -> str:
    path = "/v1/me/account/delete"
    assert (await api.post(f"{path}/codes", headers={**phone, "Idempotency-Key": uuid4().hex})).status_code == 200
    checked = await api.post(f"{path}/codes/verify", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"code": "000000"})
    assert checked.status_code == 200, checked.text[:200]
    assert checked.json().get("proof")
    return checked.json()["proof"]


async def _delete_with(api: httpx.AsyncClient, phone: dict, proof: str):
    started = time.monotonic()
    answer = await api.post("/v1/me/account/delete", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"confirm": "DELETE", "proof": proof})
    return answer, (time.monotonic() - started) * 1000


async def _deleted(user_id: str) -> bool:
    [row] = await _db.db.query("SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id = $1", [user_id])
    return row["gone"]


async def _distinct_users(count: int, avoid: set, tag: str) -> list:
    found: list = []
    seen: set = set(avoid)
    for i in range(40):
        person = await world.player(f"{tag} {i}")
        [stripe] = await _stripes([person["userId"]])
        if stripe not in seen:
            seen.add(stripe)
            found.append(person)
        if len(found) == count:
            return found
    raise AssertionError("no distinct stripes")


async def test_other_stripe_delete_finishes_while_same_stripe_gets_busy(api: httpx.AsyncClient, monkeypatch, database: _db.Db) -> None:
    first, second = await _distinct_users(2, set(), "Delete")
    first_phone = await on_the_phone(first)
    second_phone = await on_the_phone(second)
    second_proof = await _proof(api, second_phone)
    blocker = Held()
    try:
        [stripe] = await _stripes([second["userId"]])
        await _hold_stripe(blocker, stripe)
        gone, ms = await _delete_with(api, first_phone, await _proof(api, first_phone))
        assert gone.status_code in (200, 204), gone.text[:200]
        assert ms < 5000
        monkeypatch.setenv("ADULT_GROUP_DELETION_BUDGET_MS", "400")
        busy, ms = await _delete_with(api, second_phone, second_proof)
        assert busy.status_code == 503, busy.text[:200]
        assert busy.json()["error"]["details"]["reason"] == "deletion_busy"
        assert ms < 5000
        assert await _deleted(second["userId"]) is False
    finally:
        await blocker.abort()
    monkeypatch.delenv("ADULT_GROUP_DELETION_BUDGET_MS")
    gone, _ = await _delete_with(api, second_phone, second_proof)
    assert gone.status_code in (200, 204), gone.text[:200]
    assert await _deleted(second["userId"]) is True


async def test_held_stripe_admission_fails_busy_and_writes_nothing(api: httpx.AsyncClient, monkeypatch, database: _db.Db) -> None:
    monkeypatch.setenv("ADULT_GROUP_ADMISSION_BUDGET_MS", "400")
    admin = await world.player("Alex Rivera")
    admin_stripes = set(await _stripes([admin["userId"]]))
    free, held = await _distinct_users(2, admin_stripes, "Stripe")
    for person in (free, held):
        await _connect(admin["userId"], person["userId"])
    before = await _counts()
    blocker = Held()
    try:
        [stripe] = await _stripes([held["userId"]])
        await _hold_stripe(blocker, stripe)
        started = time.monotonic()
        made = await api.post(
            "/v1/threads/groups",
            headers=keyed(await on_the_phone(admin)),
            json={"name": "Busy group", "userIds": [free["userId"], held["userId"]]},
        )
        ms = (time.monotonic() - started) * 1000
        assert made.status_code == 503, made.text[:200]
        assert made.json()["error"]["details"]["reason"] == "adult_groups_busy"
        assert ms >= 200
        assert ms < 5000
        assert await _counts() == before
    finally:
        await blocker.abort()
    monkeypatch.delenv("ADULT_GROUP_ADMISSION_BUDGET_MS")
    made = await api.post(
        "/v1/threads/groups", headers=keyed(await on_the_phone(admin)), json={"name": "Busy group", "userIds": [free["userId"], held["userId"]]}
    )
    assert made.status_code == 201, made.text[:200]
    assert made.json()["created"] is True


async def test_multi_stripe_wait_costs_one_budget(api: httpx.AsyncClient, monkeypatch, database: _db.Db) -> None:
    monkeypatch.setenv("ADULT_GROUP_ADMISSION_BUDGET_MS", "500")
    admin = await world.player("Alex Rivera")
    used = set(await _stripes([admin["userId"]]))
    friends = await _distinct_users(3, used, "Multi")
    for person in friends:
        await _connect(admin["userId"], person["userId"])
    blockers = [Held(), Held()]
    try:
        for held, person in zip(blockers, friends[1:], strict=True):
            [stripe] = await _stripes([person["userId"]])
            await _hold_stripe(held, stripe)
        started = time.monotonic()
        made = await api.post(
            "/v1/threads/groups",
            headers=keyed(await on_the_phone(admin)),
            json={"name": "Multi group", "userIds": [p["userId"] for p in friends]},
        )
        ms = (time.monotonic() - started) * 1000
        assert made.status_code == 503, made.text[:200]
        assert made.json()["error"]["details"]["reason"] == "adult_groups_busy"
        assert ms < 2000
    finally:
        for held in blockers:
            await held.abort()


async def test_lifecycle_writes_bypass_held_admission_stripes(api: httpx.AsyncClient, database: _db.Db) -> None:
    crew = await _crew(3)
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people])
    user_ids = [admin["userId"], *[p["userId"] for p in people]]
    blockers = []
    try:
        for stripe in set(await _stripes(user_ids)):
            held = Held()
            await _hold_stripe(held, stripe)
            blockers.append(held)
        renamed = await api.put(f"/v1/threads/{thread_id}/name", headers=await on_the_phone(admin), json={"name": "Held rename"})
        assert renamed.status_code == 200, renamed.text[:200]
        mode = await api.put(f"/v1/threads/{thread_id}/mode", headers=await on_the_phone(admin), json={"mode": "announcement"})
        assert mode.status_code == 200, mode.text[:200]
        members = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin))
        ref = next(m["ref"] for m in members.json()["members"] if not m.get("me"))
        removed = await api.delete(f"/v1/threads/{thread_id}/members/{ref}", headers=await on_the_phone(admin))
        assert removed.status_code == 204, removed.text[:200]
        [stay] = await _db.db.query(
            "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL AND user_id <> $2 ORDER BY user_id LIMIT 1",
            [thread_id, admin["userId"]],
        )
        gossip = next(p for p in people if p["userId"] == stay["user_id"])
        left = await api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(await on_the_phone(gossip)), json={})
        assert left.status_code == 204, left.text[:200]
        gone = await api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(await on_the_phone(admin)), json={})
        assert gone.status_code == 204, gone.text[:200]
    finally:
        for held in blockers:
            await held.abort()
    assert await _violations() == []


async def test_leave_waits_for_the_conversation_lock_only(api: httpx.AsyncClient, database: _db.Db) -> None:
    first = await _crew(2)
    second = await _crew(2)
    thread_id = await _make_group(api, first["admin"], [p["userId"] for p in first["people"]])
    other_id = await _make_group(api, second["admin"], [p["userId"] for p in second["people"]])
    blocker = Held()
    try:
        await (await blocker.__aenter__()).query("SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE", [thread_id])
        waiting = asyncio.create_task(api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(await on_the_phone(first["people"][0])), json={}))
        assert await waits_for_a_lock("conversations")
        started = time.monotonic()
        other = await api.post(f"/v1/threads/{other_id}/leave", headers=keyed(await on_the_phone(second["people"][0])), json={})
        assert other.status_code == 204, other.text[:200]
        assert (time.monotonic() - started) * 1000 < 5000
        assert not waiting.done()
    finally:
        await blocker.abort()
    done = await waiting
    assert done.status_code == 204, done.text[:200]
    [row] = await _db.db.query(
        "SELECT left_at IS NOT NULL AS left FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
        [thread_id, first["people"][0]["userId"]],
    )
    assert row["left"] is True


async def test_admission_holds_shared_stripes_before_the_conversation_lock(api: httpx.AsyncClient, database: _db.Db) -> None:
    crew = await _crew(1)
    admin = crew["admin"]
    extra = await world.player("Third Friend")
    await _connect(admin["userId"], extra["userId"])
    thread_id = await _make_group(api, admin, [p["userId"] for p in crew["people"]])
    blocker = Held()
    try:
        await (await blocker.__aenter__()).query("SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE", [thread_id])
        pending = asyncio.create_task(
            api.post(
                f"/v1/threads/{thread_id}/members",
                headers=keyed(await on_the_phone(admin)),
                json={"userIds": [extra["userId"]]},
            )
        )
        want = sorted(await _stripes([admin["userId"], extra["userId"]]))
        assert await waits_for_a_lock("conversations")
        assert await _wait_locks([{"mode": "ShareLock", "granted": True, "stripe": stripe} for stripe in want])
        locks = await _class_locks()
        assert locks and all(lock["mode"] == "ShareLock" for lock in locks)
    finally:
        await blocker.abort()
    assert (await pending).status_code in (200, 201)
    assert await _class_locks() == []


async def test_deleter_holds_own_stripe_before_session_rows(api: httpx.AsyncClient, database: _db.Db) -> None:
    coach = await world.coach("Coach Dana")
    offering = await world.lesson(coach)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    coach_phone = await on_the_phone(coach)
    coach_proof = await _proof(api, coach_phone)
    blocker = Held()
    try:
        await (await blocker.__aenter__()).query("SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE", [session["id"]])
        pending = asyncio.create_task(_delete_with(api, coach_phone, coach_proof))
        [stripe] = await _stripes([coach["userId"]])
        assert await waits_for_a_lock("sessions")
        assert await _wait_locks([{"mode": "ExclusiveLock", "granted": True, "stripe": stripe}])
    finally:
        await blocker.abort()
    gone, _ = await pending
    assert gone.status_code in (200, 204), gone.text[:200]
