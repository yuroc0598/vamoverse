from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _family() -> tuple:
    teacher = await world.coach("Alex Privacy")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dana Privacy")
    leo = await world.junior(parent, "Leo Privacy", 2017)
    mia = await world.junior(parent, "Mia Privacy", 2019)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[leo["id"], mia["id"]]])
    made = await world.lesson(teacher, title="Privacy Clinic", kind="group", capacity=8, priceCents=0, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[leo["id"]], method="cash")
    return teacher, parent, session["id"]


async def _say(api: httpx.AsyncClient, me: dict, thread_id: str, body: str) -> None:
    said = await api.post(f"/v1/threads/{thread_id}/messages", headers=_new(await on_the_phone(me)), json={"body": body})
    assert said.status_code == 201, said.text[:200]


async def _share_adult(api: httpx.AsyncClient, me: dict, thread_id: str) -> None:
    friend = await world.player("Finn Friend")
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [friend["userId"]])
    shared = await api.post(f"/v1/threads/{thread_id}/messages", headers=_new(await on_the_phone(me)), json={"contact": {"player_id": player["id"]}})
    assert shared.status_code == 201, shared.text[:200]


async def _sweep(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> None:
    phone = await on_the_phone(viewer)
    listed = (await api.get("/v1/threads", headers=phone)).json()
    assert "Leo" not in str(listed) and "Mia" not in str(listed)
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    body = read.json()
    assert "Leo" not in str(body["thread"]) and "Mia" not in str(body["thread"])
    assert "parentOf" not in str(body["thread"])
    for m in body["messages"]:
        structural = {k: v for k, v in m.items() if k != "body"}
        assert "Leo" not in str(structural) and "Mia" not in str(structural)
        assert "parentOf" not in m
    assert body["thread"]["people"] == [] and body["thread"].get("peer", {}).get("children", []) == []
    seen = await api.get(f"/v1/threads/{thread_id}/members", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    assert "Leo" not in str(seen.json()) and "Mia" not in str(seen.json())
    assert all("parentOf" not in m for m in seen.json()["members"])
    found = await api.post("/v1/threads/search", headers=phone, json={"q": "Dana"})
    assert "Leo" not in str(found.json()) and "Mia" not in str(found.json())
    details = await api.get(f"/v1/threads/{thread_id}/details", headers=phone)
    if details.status_code == 200:
        assert "Leo" not in str(details.json()) and "Mia" not in str(details.json())


async def test_unbooked_sibling_never_shown(api: httpx.AsyncClient) -> None:
    teacher, parent, _session_id = await _family()
    assert teacher["providerId"] is not None
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(teacher)), json={"userId": parent["userId"]})
    thread_id = opened.json()["threadId"]
    await _say(api, teacher, thread_id, "see you Thursday")
    phone = await on_the_phone(teacher)
    seen = await api.get(f"/v1/threads/{thread_id}/members", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    assert "Mia" not in str(seen.json())
    assert "Leo" in str(seen.json()["members"])
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    assert "Mia" not in str(read.json())
    assert "Leo" in (read.json()["thread"]["subtitle"] or "")


async def test_split_view_hides_kids_from_outsiders(api: httpx.AsyncClient) -> None:
    teacher, parent, session_id = await _family()
    assert teacher["providerId"] is not None
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(teacher)), json={"userId": parent["userId"]})
    thread_id = opened.json()["threadId"]
    await _say(api, teacher, thread_id, "see you Thursday")
    stranger = await world.player("Zed Stranger")
    other_parent = await world.player("Bob Other")
    listed = (await api.get("/v1/threads", headers=await on_the_phone(stranger))).json()
    assert "Leo" not in str(listed) and "Mia" not in str(listed)
    listed = (await api.get("/v1/threads", headers=await on_the_phone(other_parent))).json()
    assert "Leo" not in str(listed) and "Mia" not in str(listed)
    member = await world.player("May Member")
    await world.booked(member, session_id)
    listed = (await api.get("/v1/threads", headers=await on_the_phone(member))).json()
    assert any(t["offeringId"] is not None for t in listed["items"])
    assert "Leo" not in str(listed) and "Mia" not in str(listed)
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], parent["userId"]])
    listed = (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()
    [row] = [t for t in listed["items"] if t["id"] == thread_id]
    assert row["subtitle"] is None
    assert "Leo" not in str(listed) and "Mia" not in str(listed)


async def _blocked_chat(api: httpx.AsyncClient) -> tuple:
    teacher, parent, _session_id = await _family()
    assert teacher["providerId"] is not None
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(teacher)), json={"userId": parent["userId"]})
    thread_id = opened.json()["threadId"]
    await _say(api, teacher, thread_id, "see you Thursday")
    await _share_adult(api, teacher, thread_id)
    phone = await on_the_phone(teacher)
    read = (await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)).json()
    assert "Leo" in str(read["thread"]["people"]) and "Leo" in str(read["thread"]["peer"].get("children", []))
    seen = (await api.get(f"/v1/threads/{thread_id}/members", headers=phone)).json()
    assert "Leo" in str(seen["members"])
    return teacher, parent, thread_id


async def test_no_kid_names_anywhere_after_coach_blocks(api: httpx.AsyncClient) -> None:
    teacher, parent, thread_id = await _blocked_chat(api)
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], parent["userId"]])
    await _sweep(api, teacher, thread_id)
    await _sweep(api, parent, thread_id)


async def test_no_kid_names_anywhere_after_parent_blocks(api: httpx.AsyncClient) -> None:
    teacher, parent, thread_id = await _blocked_chat(api)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    await _sweep(api, teacher, thread_id)
    await _sweep(api, parent, thread_id)
