from uuid import uuid4

import httpx

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _kids(teacher: dict, parent: dict) -> None:
    year = clock.business_now().year
    leo = await world.junior(parent, "Leo Kim", year - 9)
    noah = await world.junior(parent, "Noah Kim", year - 13)
    for kid in (leo, noah):
        await db.db.query("INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'booking')", [teacher["providerId"], kid["id"]])


async def _subtitle(api: httpx.AsyncClient, me: dict[str, str], thread_id: str):
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=me)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["thread"]["subtitle"]


async def test_coach_reads_kids_with_age(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    await _kids(teacher, parent)
    phone = await on_the_phone(parent)
    opened = await api.post(THREADS, headers=_new(phone), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    assert await _subtitle(api, await on_the_phone(teacher), thread_id) == "Noah 13 · Leo 9"
    assert await _subtitle(api, phone, thread_id) is None


async def test_people_and_players_oldest_first(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    await world.junior(parent, "Leo Kim", 2017)
    await world.junior(parent, "Noah Kim", 2016)
    for name in ("Leo Kim", "Noah Kim"):
        [kid] = await db.db.query("SELECT id FROM players WHERE display_name = $1 AND guardian_user_id = $2", [name, parent["userId"]])
        await db.db.query("INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'booking')", [teacher["providerId"], kid["id"]])
    opened = await api.post(THREADS, headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    thread_id = opened.json()["threadId"]
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(await on_the_phone(teacher)), json={"body": "hi"})
    assert said.status_code == 201, said.text[:200]
    listed = (await api.get(THREADS, headers=await on_the_phone(teacher))).json()
    [row] = [t for t in listed["items"] if t["id"] == thread_id]
    assert row["subtitle"] is None
    read = await api.get(f"{THREADS}/{thread_id}/messages", headers=await on_the_phone(teacher))
    assert [p["name"] for p in read.json()["thread"]["people"]] == ["Noah Kim", "Leo Kim"]
    seen = await api.get(f"{THREADS}/{thread_id}/members", headers=await on_the_phone(teacher))
    [entry] = [m for m in seen.json()["members"] if m["label"] == "Dave Kim"]
    assert [p["name"] for p in entry["players"]] == ["Noah Kim", "Leo Kim"]


async def test_no_kids_no_line(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    player = await world.player("Maya Chen")
    opened = await api.post(THREADS, headers=_new(await on_the_phone(player)), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    assert await _subtitle(api, await on_the_phone(teacher), opened.json()["threadId"]) is None


async def test_pair_with_parent_shows_kids_to_coach(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    parent = await world.player("Dave Kim")
    await _kids(teacher, parent)
    opened = await api.post(THREADS, headers=_new(await on_the_phone(teacher)), json={"userId": parent["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    assert await _subtitle(api, await on_the_phone(teacher), opened.json()["threadId"]) == "Noah 13 · Leo 9"


async def test_same_name_starts_with_username_while_doubled(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    first = await world.player("Dave Kim")
    await world.player("Dave Kim")
    await _kids(teacher, first)
    opened = await api.post(THREADS, headers=_new(await on_the_phone(first)), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    seen = await api.get(f"{THREADS}/{opened.json()['threadId']}/messages", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    thread = seen.json()["thread"]
    assert thread["subtitle"] == f"@{thread['username']} · Noah 13 · Leo 9"
