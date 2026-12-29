import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _connect(api: httpx.AsyncClient, a: dict, b: dict) -> None:
    asked = await api.post("/v1/connection-requests", headers=_once(await on_the_phone(a)), json={"userId": b["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(b)))
    assert accepted.status_code == 201, accepted.text[:200]


async def _group(api: httpx.AsyncClient, maker: dict, name: str, members: list[dict], start_time: str = "18:00") -> str:
    maker_phone = await on_the_phone(maker)
    await world.lesson(maker, title=name, capacity=10, startTime=start_time, allowOverlap=True)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 1", [maker["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for other in members:
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(other)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    started = await api.post("/v1/threads", headers=_once(maker_phone), json={"sessionId": session["id"]})
    assert started.status_code == 201, started.text[:200]
    return started.json()["threadId"]


async def _refs(api: httpx.AsyncClient, phone: dict, thread_id: str) -> list[dict]:
    members = await api.get(f"/v1/threads/{thread_id}/members", headers=phone)
    assert members.status_code == 200, members.text[:200]
    return [{"label": m["label"], "ref": m["mention"]} for m in members.json()["members"] if m.get("mention")]


async def test_mention_refs_are_opaque_stable_and_per_sender(api: httpx.AsyncClient) -> None:
    maker = await world.coach("Coach May")
    others = [await world.player(name) for name in ("Sam Okafor", "Olive Quinn", "Dana Cruz")]
    thread_id = await _group(api, maker, "Clinic", others)
    mine = await _refs(api, await on_the_phone(others[0]), thread_id)
    assert len(mine) == 3
    for r in mine:
        assert re.fullmatch(r"[A-Za-z0-9_-]{22}", r["ref"]), r
    again = await _refs(api, await on_the_phone(others[0]), thread_id)
    assert again == mine
    coach_ref = next(r["ref"] for r in mine if r["label"] == "Coach May")
    olive_ref = next(r["ref"] for r in await _refs(api, await on_the_phone(others[1]), thread_id) if r["label"] == "Coach May")
    assert coach_ref != olive_ref
    other = await _group(api, maker, "Other clinic", others[:2], start_time="09:00")
    other_ref = next(r["ref"] for r in await _refs(api, await on_the_phone(others[0]), other) if r["label"] == "Coach May")
    assert other_ref != coach_ref


async def test_mention_send_labels_reader_only_and_hides_refs(api: httpx.AsyncClient) -> None:
    maker = await world.coach("Coach May")
    sam = await world.player("Sam Okafor")
    thread_id = await _group(api, maker, "Clinic", [sam])
    sam_phone = await on_the_phone(sam)
    refs = await _refs(api, sam_phone, thread_id)
    assert len(refs) == 1
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(sam_phone), json={"body": "Hi @member", "mentions": [refs[0]["ref"]]})
    assert sent.status_code == 201, sent.text[:200]
    assert "usr_" not in sent.text and "playerId" not in sent.json()
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(maker))
    assert read.status_code == 200, read.text[:200]
    [message] = [m for m in read.json()["messages"] if m.get("body") == "Hi @member"]
    assert "usr_" not in str(message.get("mentionSpans")) and "playerId" not in str(message.get("mentionSpans"))


async def test_invalid_mention_refuses_whole_send(api: httpx.AsyncClient) -> None:
    maker = await world.coach("Coach May")
    sam = await world.player("Sam Okafor")
    thread_id = await _group(api, maker, "Clinic", [sam])
    sam_phone = await on_the_phone(sam)
    before = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1", [thread_id])
    refused = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(sam_phone), json={"body": "Hi @member", "mentions": ["bogus-ref-0123456789"]})
    assert refusal(refused) == (422, "invalid_input", "mention_invalid"), refused.text[:200]
    after = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1", [thread_id])
    assert after == before
    assert await db.db.query("SELECT 1 FROM chat_message_mentions") == []
