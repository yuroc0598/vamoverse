import hashlib

import httpx

from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session
from tests import world
from tests.api.people import HERE, on_the_phone, on_this_page, refusal


async def _connect(a: str, b: str) -> None:
    low, high = sorted([a, b])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])


async def _crew() -> dict:
    admin = await world.player("Alex Rivera")
    people = [await world.player(f"Friend {i}") for i in range(1, 5)]
    for person in people:
        await _connect(admin["userId"], person["userId"])
    return {"admin": admin, "people": people}


async def _make_group(api: httpx.AsyncClient, admin: dict, ids: list, tag: str) -> str:
    made = await api.post(
        "/v1/threads/groups",
        headers=await on_the_phone(admin),
        json={"name": "Saturday crew", "userIds": ids},
    )
    assert made.status_code == 201, made.text[:200]
    return made.json()["threadId"]


async def _snapshot(thread_id: str) -> dict:
    [row] = await db.db.query(
        "SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS groups,"
        " (SELECT count(*)::int FROM conversation_members) AS members,"
        " (SELECT count(*)::int FROM chat_group_requests) AS requests,"
        " (SELECT count(*)::int FROM rate_limits WHERE key LIKE 'add-group-members:%') AS limits,"
        " (SELECT title FROM conversations WHERE id = $1) AS title,"
        " (SELECT mode FROM conversations WHERE id = $1) AS mode,"
        " (SELECT owner_user_id FROM conversations WHERE id = $1) AS owner",
        [thread_id],
    )
    return dict(row)


async def _other_ref(api: httpx.AsyncClient, admin: dict, thread_id: str) -> str:
    listed = await api.get(f"/v1/threads/{thread_id}/members", headers=await on_the_phone(admin))
    assert listed.status_code == 200, listed.text[:200]
    return next(m["ref"] for m in listed.json()["members"] if not m["me"])


async def _web_with_boundary(user_id: str, boundary: str | None) -> dict:
    token = (await create_session(db.db, user_id, "web"))["token"]
    headers = {"cookie": f"{web_cookie_name()}={token}", "origin": HERE}
    if boundary is not None:
        headers["X-Page-Session"] = boundary
    return headers


async def _stale_pair(admin: dict) -> tuple:

    mine = (await create_session(db.db, admin["userId"], "web"))["token"]
    other = (await create_session(db.db, admin["userId"], "web"))["token"]
    mine_key = (await db.db.query("SELECT id FROM auth_sessions WHERE access_hash = $1", [hashlib.sha256(mine.encode()).hexdigest()]))[0]["id"]
    other_key = (await db.db.query("SELECT id FROM auth_sessions WHERE access_hash = $1", [hashlib.sha256(other.encode()).hexdigest()]))[0]["id"]
    assert chat_boundary_of(other_key) != chat_boundary_of(mine_key)
    base = {"cookie": f"{web_cookie_name()}={mine}", "origin": HERE}
    return base, chat_boundary_of(other_key)


async def test_guarded_group_writes_refuse_a_stale_page_and_write_nothing(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people[:3]], "matrix")
    ref = await _other_ref(api, admin, thread_id)
    base, stale = await _stale_pair(admin)
    calls = [
        ("GET", "/v1/threads/groups/people", {}),
        ("POST", "/v1/threads/groups", {"name": "Never made", "userIds": [people[3]["userId"]]}),
        ("POST", f"/v1/threads/{thread_id}/members", {"userIds": [people[3]["userId"]]}),
        ("DELETE", f"/v1/threads/{thread_id}/members/{ref}", None),
        ("PUT", f"/v1/threads/{thread_id}/name", {"name": "Hijacked"}),
        ("PUT", f"/v1/threads/{thread_id}/mode", {"mode": "announcement"}),
        ("POST", f"/v1/threads/{thread_id}/leave", {}),
    ]
    before = await _snapshot(thread_id)
    for method, path, body in calls:
        for headers in (dict(base), {**base, "X-Page-Session": stale}):
            answer = await api.request(method, path, headers=headers, json=body)
            assert refusal(answer) == (401, "unauthorized", "session_changed"), (method, path, answer.status_code, answer.text[:200])
    assert await _snapshot(thread_id) == before


async def test_guarded_group_writes_accept_the_current_page_and_keep_shapes(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    headers = await on_this_page(admin)
    seen = await api.get("/v1/threads/groups/people", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    assert set(seen.json()) == {"people"}
    made = await api.post(
        "/v1/threads/groups",
        headers={**headers, "Idempotency-Key": "web-page-key-1"},
        json={"name": "From the web", "userIds": [people[3]["userId"]]},
    )
    assert made.status_code == 201, made.text[:200]
    assert set(made.json()) == {"created", "threadId"}
    assert made.json()["created"] is True
    replay = await api.post(
        "/v1/threads/groups",
        headers={**headers, "Idempotency-Key": "web-page-key-1"},
        json={"name": "From the web", "userIds": [people[3]["userId"]]},
    )
    assert replay.json() == made.json(), replay.text[:200]
    assert replay.headers.get("Idempotency-Replayed") == "true"
    clashing = await api.post(
        "/v1/threads/groups",
        headers={**headers, "Idempotency-Key": "web-page-key-1"},
        json={"name": "Another name", "userIds": [people[3]["userId"]]},
    )
    assert refusal(clashing) == (409, "conflict", "key_reused"), clashing.text[:200]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people[:3]], "shapes")
    added = await api.post(f"/v1/threads/{thread_id}/members", headers=headers, json={"userIds": [people[3]["userId"]]})
    assert added.json() == {"memberCount": 5}, added.text[:200]
    renamed = await api.put(f"/v1/threads/{thread_id}/name", headers=headers, json={"name": "Renamed on web"})
    assert renamed.json() == {"title": "Renamed on web"}, renamed.text[:200]
    mode = await api.put(f"/v1/threads/{thread_id}/mode", headers=headers, json={"mode": "announcement"})
    assert mode.json() == {"mode": "announcement"}, mode.text[:200]
    ref = await _other_ref(api, admin, thread_id)
    removed = await api.request("DELETE", f"/v1/threads/{thread_id}/members/{ref}", headers=headers)
    assert removed.status_code == 204, removed.text[:200]
    left = await api.post(f"/v1/threads/{thread_id}/leave", headers=headers, json={})
    assert left.status_code == 204, left.text[:200]


async def test_bearer_group_writes_need_no_page_session(api: httpx.AsyncClient) -> None:
    crew = await _crew()
    admin, people = crew["admin"], crew["people"]
    headers = await on_the_phone(admin)
    seen = await api.get("/v1/threads/groups/people", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    made = await api.post("/v1/threads/groups", headers=headers, json={"name": "Native group", "userIds": [people[3]["userId"]]})
    assert made.status_code == 201, made.text[:200]
    thread_id = await _make_group(api, admin, [p["userId"] for p in people[:3]], "native")
    added = await api.post(f"/v1/threads/{thread_id}/members", headers=headers, json={"userIds": [people[3]["userId"]]})
    assert added.json() == {"memberCount": 5}, added.text[:200]
    renamed = await api.put(f"/v1/threads/{thread_id}/name", headers=headers, json={"name": "Native rename"})
    assert renamed.status_code == 200, renamed.text[:200]
    left = await api.post(f"/v1/threads/{thread_id}/leave", headers=headers, json={})
    assert left.status_code == 204, left.text[:200]


async def test_coach_group_leave_needs_no_boundary_but_a_wrong_one_is_refused(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Dana")
    parent = await world.player("Parent Pat")
    offering = await world.lesson(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(parent, session["id"])
    base, stale = await _stale_pair(parent)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"offeringId": offering["offering"]["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    thread_id = opened.json()["threadId"]
    held = await api.post(f"/v1/threads/{thread_id}/leave", headers=await on_the_phone(parent), json={})
    assert refusal(held) == (409, "conflict", None), held.text[:200]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() - interval '30 minutes' WHERE id = $1", [session["id"]])
    denied = await api.post(f"/v1/threads/{thread_id}/leave", headers={**base, "X-Page-Session": stale}, json={})
    assert refusal(denied) == (401, "unauthorized", "session_changed"), denied.text[:200]
    left = await api.post(f"/v1/threads/{thread_id}/leave", headers=base, json={})
    assert left.status_code == 204, left.text[:200]
    [row] = await db.db.query(
        "SELECT left_at IS NOT NULL AS gone FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, parent["userId"]]
    )
    assert row["gone"] is True
