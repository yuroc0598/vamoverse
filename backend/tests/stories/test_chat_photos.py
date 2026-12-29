import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_this_page
from tests.stories.conftest import keyed
from tests.stories.test_photo_flow import _image


async def _photo(api: httpx.AsyncClient, headers: dict) -> str:
    made = await api.put("/v1/me/photo", headers=headers, json={"image": _image()})
    assert made.status_code == 200, made.text[:200]
    return made.json()["photoUrl"]


async def _book(api: httpx.AsyncClient, headers: dict, session_id: str) -> None:
    made = await api.post("/v1/bookings", headers=headers, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:200]


async def _send(api: httpx.AsyncClient, headers: dict, thread_id: str, body: str) -> None:
    made = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(headers), json={"body": body})
    assert made.status_code == 201, made.text[:200]


async def _read(api: httpx.AsyncClient, headers: dict, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["messages"]


async def _members(api: httpx.AsyncClient, headers: dict, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/members", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["members"]


async def test_group_hides_photos_until_show_name_but_coach_sees(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, title="Clinic", capacity=6)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    dana = await world.player("Dana Cruz")
    maya_phone = await on_the_phone(maya)
    photo_url = await _photo(api, maya_phone)
    await _book(api, maya_phone, session["id"])
    await _book(api, await on_the_phone(dana), session["id"])
    [thread] = [t for t in (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()["items"] if t["kind"] != "direct"]
    await _send(api, maya_phone, thread["id"], "Hi all")
    dana_page = await on_this_page(dana)
    [last] = await _read(api, dana_page, thread["id"])
    assert last["senderPhotoUrl"] is None
    assert photo_url not in (await api.get(f"/v1/threads/{thread['id']}/members", headers=dana_page)).text
    coach_page = await on_this_page(teacher)
    [coach_last] = await _read(api, coach_page, thread["id"])
    assert coach_last["senderName"] == "Maya Chen"
    assert coach_last["senderPhotoUrl"] == photo_url
    assert (await api.put(f"/v1/threads/{thread['id']}/show-name", headers=maya_phone, json={"show": True})).status_code == 200
    [shown] = await _read(api, dana_page, thread["id"])
    assert shown["senderName"] == "Maya Chen"
    assert shown["senderPhotoUrl"] == photo_url
    maya_row = next(row for row in await _members(api, dana_page, thread["id"]) if not row["me"] and not row["coach"])
    assert maya_row["label"] == "Maya Chen"
    assert maya_row["photoUrl"] == photo_url
    found = await api.post("/v1/people/search", headers=await on_the_phone(teacher), json={"query": "Maya"})
    assert found.status_code == 200, found.text[:200]
    assert next(row for row in found.json()["results"] if row["userId"] == maya["userId"])["photoUrl"] == photo_url
    direct = await api.post("/v1/threads", headers=keyed(maya_phone), json={"providerId": teacher["providerId"]})
    assert direct.status_code == 201, direct.text[:200]
    await _send(api, maya_phone, direct.json()["threadId"], "Hi coach")
    direct_last = next(m for m in await _read(api, coach_page, direct.json()["threadId"]) if m.get("body") == "Hi coach")
    assert direct_last["senderPhotoUrl"] == photo_url


async def test_thread_list_shows_photos_only_on_direct_rows(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, title="Clinic", capacity=6)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    dana = await world.player("Dana Cruz")
    maya_phone = await on_the_phone(maya)
    maya_photo = await _photo(api, maya_phone)
    coach_photo = await _photo(api, await on_the_phone(teacher))
    dana_photo = await _photo(api, await on_the_phone(dana))
    await _book(api, maya_phone, session["id"])
    [group] = [t for t in (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()["items"] if t["kind"] != "direct"]
    await _send(api, await on_the_phone(teacher), group["id"], "Welcome")
    direct = await api.post("/v1/threads", headers=keyed(maya_phone), json={"providerId": teacher["providerId"]})
    assert direct.status_code == 201, direct.text[:200]
    await _send(api, maya_phone, direct.json()["threadId"], "Hi coach")
    asked = await api.post("/v1/connection-requests", headers=await on_the_phone(dana), json={"userId": maya["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    [incoming] = (await api.get("/v1/connection-requests", headers=maya_phone)).json()["incoming"]
    accepted = await api.post(f"/v1/connection-requests/{incoming['requestId']}/accept", headers=maya_phone)
    assert accepted.status_code == 201, accepted.text[:200]
    await _send(api, await on_the_phone(dana), accepted.json()["threadId"], "Hi Maya")

    async def _photos(person: dict) -> dict:
        rows = (await api.get("/v1/threads", headers=await on_the_phone(person))).json()["items"]
        return {row["id"]: row["photoUrl"] for row in rows}

    assert await _photos(maya) == {group["id"]: None, direct.json()["threadId"]: coach_photo, accepted.json()["threadId"]: dana_photo}
    assert await _photos(teacher) == {group["id"]: None, direct.json()["threadId"]: maya_photo}
    assert await _photos(dana) == {accepted.json()["threadId"]: maya_photo}
