from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _found(api: httpx.AsyncClient, phone: dict[str, str], name: str) -> dict:
    answer = await api.post("/v1/threads/search", headers=phone, json={"q": name})
    assert answer.status_code == 200, answer.text[:300]
    [person] = [p for p in answer.json()["people"] if p["name"] == name]
    return person


async def _open(api: httpx.AsyncClient, phone: dict[str, str], body: dict[str, str]) -> str:
    answer = await api.post("/v1/threads", headers={**phone, "Idempotency-Key": uuid4().hex}, json=body)
    assert answer.status_code == 201, answer.text[:300]
    return answer.json()["threadId"]


async def test_a_found_person_opens_with_what_the_search_says(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Alex Rivera")
    dave = await world.player("Dave Kim")
    await world.player("Priya Shah")
    for viewer, name in ((dave, "Priya Shah"), (dave, "Alex Rivera"), (coach, "Priya Shah"), (coach, "Dave Kim")):
        phone = await on_the_phone(viewer)
        person = await _found(api, phone, name)
        assert len(person["target"]) == 1, person["target"]
        first = await _open(api, phone, person["target"])
        assert await _open(api, phone, person["target"]) == first


async def test_a_student_and_a_parent_keep_the_one_chat_they_have(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Alex Rivera")
    maya = await world.player("Maya Chen")
    dave = await world.player("Dave Kim")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    noah = await world.junior(dave, "Noah Kim", 2016)
    lesson = await world.lesson(coach, kind="group", capacity=6, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(maya, session["id"])
    await world.booked(dave, session["id"], playerIds=[noah["id"]])
    phone = await on_the_phone(coach)
    [adult] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    assert await _open(api, phone, (await _found(api, phone, "Maya Chen"))["target"]) == await _open(api, phone, {"playerId": adult["id"]})
    assert await _open(api, phone, (await _found(api, phone, "Dave Kim"))["target"]) == await _open(api, phone, {"playerId": noah["id"]})
    for family in (maya, dave):
        theirs = await on_the_phone(family)
        assert await _open(api, theirs, (await _found(api, theirs, "Alex Rivera"))["target"]) == await _open(api, theirs, {"providerId": coach["providerId"]})
