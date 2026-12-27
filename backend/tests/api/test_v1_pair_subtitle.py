from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_pair_chat_has_no_group_subtitle(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    mine = await on_the_phone(maya)
    opened = await api.post(THREADS, headers=_new(mine), json={"userId": leo["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=mine)
    assert seen.status_code == 200, seen.text[:200]
    assert (seen.json()["thread"]["subtitle"], seen.json()["thread"]["username"]) == (None, leo["username"])
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(mine), json={"body": "hi"})
    assert said.status_code == 201, said.text[:200]
    listed = await api.get(THREADS, headers=mine)
    assert listed.status_code == 200, listed.text[:200]
    [item] = [t for t in listed.json()["items"] if t["id"] == thread_id]
    assert item["subtitle"] is None
