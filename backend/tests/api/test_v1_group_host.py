from uuid import uuid4

import httpx

from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.sending import send_message
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _connected(a: dict, b: dict) -> None:
    low, high = sorted([a["userId"], b["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'booking')", [low, high])


async def _crew() -> tuple:
    anna = await world.player("Anna Host")
    bob = await world.player("Bob Host")
    await _connected(anna, bob)
    out = await groups.new_group(anna, {"requestId": f"req-host-{uuid4().hex[:8]}", "name": "Crew", "userIds": [bob["userId"]]})
    return anna, bob, out["threadId"]


async def test_owner_is_host_with_real_name(api: httpx.AsyncClient) -> None:
    _anna, bob, thread = await _crew()
    seen = await api.get(f"/v1/threads/{thread}/members", headers=await on_the_phone(bob))
    assert seen.status_code == 200, seen.text[:200]
    by_label = {m["label"]: m for m in seen.json()["members"]}
    assert by_label["Anna Host"]["coach"] is True
    assert by_label["Bob Host"]["coach"] is False


async def test_owner_may_pin(api: httpx.AsyncClient) -> None:
    anna, bob, thread = await _crew()
    await send_message(db.db, bob, thread, "hi all")
    owner_seen = await list_messages(db.db, anna, thread, PageRequest(20, "", None))
    assert [m["can"]["pin"] for m in owner_seen["messages"] if m["kind"] == "text"] == [True]
    member_seen = await list_messages(db.db, bob, thread, PageRequest(20, "", None))
    assert [m["can"]["pin"] for m in member_seen["messages"] if m["kind"] == "text"] == [False]
    [text] = [m for m in owner_seen["messages"] if m["kind"] == "text"]
    pinned = await api.post(f"/v1/threads/{thread}/pinned-messages", headers=_new(await on_the_phone(anna)), json={"messageId": text["id"]})
    assert pinned.status_code == 200, pinned.text[:200]
    refused = await api.post(f"/v1/threads/{thread}/pinned-messages", headers=_new(await on_the_phone(bob)), json={"messageId": text["id"]})
    assert refused.status_code == 403, refused.text[:200]


async def test_announcement_names_owner(api: httpx.AsyncClient) -> None:
    anna, bob, thread = await _crew()
    await db.db.query("UPDATE conversations SET mode = 'announcement' WHERE id = $1", [thread])
    view = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(bob))
    assert view.status_code == 200, view.text[:200]
    assert view.json()["thread"]["cantSend"] == "Only Anna posts here."
    owner_view = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(anna))
    assert owner_view.json()["thread"]["cantSend"] is None


async def test_coach_block_hides_list_photo(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Photo")
    family = await world.player("Dave Photo")
    assert teacher["providerId"] is not None
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(teacher)), json={"userId": family["userId"]})
    thread_id = opened.json()["threadId"]
    await send_message(db.db, teacher, thread_id, "hi")
    await db.db.query("UPDATE users SET avatar_url = 'https://pic.test/d.png' WHERE id = $1", [family["userId"]])
    before = await api.get("/v1/threads", headers=await on_the_phone(teacher))
    [row] = [t for t in before.json()["items"] if t["id"] == thread_id]
    assert row["photoUrl"] == "https://pic.test/d.png"
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], family["userId"]])
    after = await api.get("/v1/threads", headers=await on_the_phone(teacher))
    [row] = [t for t in after.json()["items"] if t["id"] == thread_id]
    assert row["photoUrl"] is None


async def test_found_second_line_for_coach(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Finder")
    parent = await world.player("Dave Finder")
    year = 2026
    noah = await world.junior(parent, "Noah Finder", year - 13)
    leo = await world.junior(parent, "Leo Finder", year - 9)
    for kid in (noah, leo):
        await db.db.query("INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'booking')", [teacher["providerId"], kid["id"]])
    await db.db.query("UPDATE users SET city = 'Fremont' WHERE id = $1", [parent["userId"]])
    found = await api.post("/v1/threads/search", headers=await on_the_phone(teacher), json={"q": "Dave Finder"})
    assert found.status_code == 200, found.text[:200]
    [dave] = [p for p in found.json()["people"] if p["name"] == "Dave Finder"]
    assert dave["secondLine"] == "Noah and Leo · Fremont"
    stranger = await api.post("/v1/threads/search", headers=await on_the_phone(await world.player("Zed Other")), json={"q": "Dave Finder"})
    others = [p for p in stranger.json()["people"] if p["name"] == "Dave Finder"]
    assert all(p["secondLine"] is None for p in others)
