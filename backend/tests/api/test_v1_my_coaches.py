from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.threads import one_to_one_thread
from app.domains.packages.service.sell import buy_package
from tests import world
from tests.api.people import on_the_phone


async def _junior_booking(api: httpx.AsyncClient, coach: dict, parent: dict, kid: dict) -> str:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent_headers = await on_the_phone(parent)
    assert (await api.patch(f"/v1/players/{kid['id']}", headers=parent_headers, json={"tier": "beginner"})).status_code == 200
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="all", startDate=world.in_days(3))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    return session["id"]


async def test_my_coaches_answer(api: httpx.AsyncClient) -> None:
    parent = await world.player("Pam Coaches")
    kid = await world.junior(parent, "Noah Coaches", 2016)
    first = await world.coach("Alex First")
    second = await world.coach("Ben Second")
    await db.db.query("UPDATE users SET avatar_url = 'https://img.test/alex.png' WHERE id = $1", [first["userId"]])
    await _junior_booking(api, first, parent, kid)
    lesson = await world.lesson(second, kind="private", capacity=1, priceCents=0, audience="adults", startDate=world.in_days(5))
    [own] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(parent, own["id"], method="cash")
    first_headers = await on_the_phone(first)
    pack = (
        await api.post(
            "/v1/coach/packages",
            headers={**first_headers, "Idempotency-Key": uuid4().hex},
            json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"]},
        )
    ).json()
    await buy_package(db.db, parent["userId"], parent["displayName"], pack["id"], "cash", None)
    await db.db.query("UPDATE package_purchases SET status = 'active' WHERE owner_user_id = $1 AND provider_id = $2", [parent["userId"], first["providerId"]])
    thread_id = await one_to_one_thread(db.db, parent["userId"], first["userId"])
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [first["providerId"]])

    items = (await api.get("/v1/me/coaches", headers=await on_the_phone(parent))).json()["items"]
    assert [c["name"] for c in items] == ["Alex First", "Ben Second"]
    mine = items[0]
    assert (mine["photoUrl"], mine["roleLabel"]) == ("https://img.test/alex.png", "Coach")
    assert (mine["nextLesson"]["childName"], mine["nextLesson"]["title"]) == ("Noah", "Clinic")
    assert (mine["prepaidLeft"], [p["left"] for p in mine["packs"]]) == (10, [10])
    assert (mine["bookPath"], mine["messagePath"]) == (f"/p/{slug['slug']}/book", f"/messages/{thread_id}")
    other = items[1]
    assert (other["nextLesson"]["childName"], other["prepaidLeft"]) == (None, 0)
    assert other["messagePath"] is not None and other["messagePath"].startswith("/messages/")


async def test_my_coaches_empty(api: httpx.AsyncClient) -> None:
    player = await world.player("Lonely Player")
    items = (await api.get("/v1/me/coaches", headers=await on_the_phone(player))).json()["items"]
    assert items == []


async def test_my_coaches_hide_blocked_both_ways(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Block")
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2016)
    await _junior_booking(api, teacher, parent, kid)
    mine = await on_the_phone(parent)

    async def _names() -> list[str]:
        found = await api.get("/v1/me/coaches", headers=mine)
        assert found.status_code == 200, found.text[:200]
        return [c["name"] for c in found.json()["items"]]

    async def _kid_coaches() -> list[str]:
        listed = (await api.get("/v1/players", headers=mine)).json()["items"]
        child = next(player for player in listed if player["id"] == kid["id"])
        return [c["name"] for c in child["coaches"]]

    assert "Alex Block" in await _names()
    assert "Alex Block" in await _kid_coaches()
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], parent["userId"]])
    assert "Alex Block" not in await _names()
    assert "Alex Block" not in await _kid_coaches()
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], parent["userId"]])
    assert "Alex Block" in await _names()
    assert "Alex Block" in await _kid_coaches()
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    assert "Alex Block" not in await _names()
    assert "Alex Block" not in await _kid_coaches()
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [parent["userId"], teacher["userId"]])
    assert "Alex Block" in await _names()
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], parent["userId"]])
    assert "Alex Block" not in await _names()
    picked = (await api.get("/v1/search", headers=mine, params={"q": "Alex"})).json()
    assert "Alex Block" not in [c["name"] for c in picked["yourCoaches"]]
