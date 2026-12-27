from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.chat.service.sending import send_message
from tests import world
from tests.api.people import on_the_phone, refusal

THREADS = "/v1/threads"
FOLLOWS = "/v1/follows"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _pair(api: httpx.AsyncClient, me: dict[str, str], other_id: str) -> str:
    opened = await api.post(THREADS, headers=_new(me), json={"userId": other_id})
    assert opened.status_code == 201, opened.text[:200]
    return opened.json()["threadId"]


async def _view(api: httpx.AsyncClient, me: dict[str, str], thread_id: str) -> dict:
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=me)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["thread"]


async def _say(api: httpx.AsyncClient, me: dict[str, str], thread_id: str, body: str = "hello") -> httpx.Response:
    return await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(me), json={"body": body})


async def test_three_texts_then_refused(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    mine, theirs = await on_the_phone(maya), await on_the_phone(leo)
    thread_id = await _pair(api, mine, leo["userId"])
    assert (await _view(api, mine, thread_id))["messagesLeft"] == 3
    for n in range(3):
        said = await _say(api, mine, thread_id, f"hello {n}")
        assert said.status_code == 201, said.text[:200]
    view = await _view(api, mine, thread_id)
    assert (view["messagesLeft"], view["cantSend"], view["cantSendReason"]) == (
        0,
        "You sent 3 messages. You can write more once you and Leo follow each other.",
        "limit_reached",
    )
    fourth = await _say(api, mine, thread_id, "one more")
    assert refusal(fourth) == (403, "forbidden", "limit_reached")
    assert fourth.json()["error"]["message"] == "You sent 3 messages. You can write more once you and Leo follow each other. Nothing was sent."
    answer = await _say(api, theirs, thread_id, "hi back")
    assert answer.status_code == 201, answer.text[:200]


async def test_place_while_limited_refused_without_counting(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    mine = await on_the_phone(maya)
    thread_id = await _pair(api, mine, leo["userId"])
    shared = await api.post(
        f"{THREADS}/{thread_id}/messages",
        headers=_new(mine),
        json={"body": "here", "location": {"lat": 37.5, "lng": -121.9, "label": "Courts"}},
    )
    assert refusal(shared) == (403, "forbidden", "limit_rich")
    assert (await _view(api, mine, thread_id))["messagesLeft"] == 3
    said = await _say(api, mine, thread_id)
    assert said.status_code == 201, said.text[:200]


async def test_mutual_follow_lifts_the_limit(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    mine, theirs = await on_the_phone(maya), await on_the_phone(leo)
    thread_id = await _pair(api, mine, leo["userId"])
    first = await api.post(FOLLOWS, headers=_new(mine), json={"userId": leo["userId"]})
    assert first.status_code in (200, 201), first.text[:200]
    view = await _view(api, mine, thread_id)
    assert (view["follow"], view["messagesLeft"]) == ({"following": True, "followedBy": False, "connected": False}, 3)
    back = await api.post(FOLLOWS, headers=_new(theirs), json={"userId": maya["userId"]})
    assert back.status_code in (200, 201), back.text[:200]
    view = await _view(api, mine, thread_id)
    assert (view["follow"]["connected"], view["messagesLeft"], view["cantSend"], view["cantSendReason"]) == (True, None, None, None)
    for n in range(4):
        said = await _say(api, mine, thread_id, f"free {n}")
        assert said.status_code == 201, said.text[:200]


async def test_unverified_phone_cannot_write_while_limited(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    mine, theirs = await on_the_phone(maya), await on_the_phone(leo)
    thread_id = await _pair(api, mine, leo["userId"])
    await db.db.query("UPDATE users SET phone_verified_at = NULL WHERE id = $1", [maya["userId"]])
    said = await _say(api, mine, thread_id)
    assert refusal(said) == (403, "forbidden", "phone_not_verified")
    maya["phoneVerified"] = False
    with pytest.raises(AppError) as caught:
        await send_message(db.db, maya, thread_id, "hi")
    assert (caught.value.reason, "phone number" in caught.value.message) == ("phone_not_verified", True)
    first = await api.post(FOLLOWS, headers=_new(theirs), json={"userId": maya["userId"]})
    assert first.status_code in (200, 201), first.text[:200]
    await db.db.query("UPDATE users SET phone_verified_at = now() WHERE id = $1", [maya["userId"]])
    back = await api.post(FOLLOWS, headers=_new(mine), json={"userId": leo["userId"]})
    assert back.status_code in (200, 201), back.text[:200]
    said = await _say(api, mine, thread_id, "connected now")
    assert said.status_code == 201, said.text[:200]
