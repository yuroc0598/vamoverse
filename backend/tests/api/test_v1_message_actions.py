from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from app.domains.chat.service import adult_group as groups
from tests import world
from tests.api.people import on_the_phone, on_the_website, on_this_page, refusal

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _connected(a: Actor, b: Actor) -> None:
    low, high = sorted([a["userId"], b["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'booking')", [low, high])


async def _pair(api: httpx.AsyncClient) -> tuple:
    anna = await world.player("Anna Act")
    bob = await world.player("Bob Act")
    await _connected(anna, bob)
    phone = await on_the_phone(anna)
    opened = await api.post(THREADS, headers=_new(phone), json={"userId": bob["userId"]})
    assert opened.status_code == 201, opened.text[:200]
    return anna, bob, opened.json()["threadId"]


async def _said(api: httpx.AsyncClient, phone: dict[str, str], thread_id: str, body: str, extra: dict | None = None) -> dict:
    payload = {"body": body, **(extra or {})}
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json=payload)
    assert said.status_code == 201, said.text[:300]
    return said.json()


async def _read(api: httpx.AsyncClient, phone: dict[str, str], thread_id: str) -> list[dict]:
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=phone)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["messages"]


async def test_send_with_quote_and_bad_quotes(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    first = await _said(api, await on_the_phone(anna), thread_id, "first line here")
    answer = await _said(api, await on_the_phone(bob), thread_id, "agree", {"quoteOf": first["id"]})
    assert answer["quote"] == {"id": first["id"], "name": "Anna Act", "oneLine": "first line here", "deleted": False}
    assert answer["editedAt"] is None and answer["deleted"] is False and answer["reactions"] == []
    assert answer["can"] == {"quote": True, "react": True, "edit": True, "delete": True, "pin": False, "report": False}
    zed, _, other_id = await _pair(api)
    foreign = await api.post(f"{THREADS}/{other_id}/messages", headers=_new(await on_the_phone(zed)), json={"body": "x", "quoteOf": first["id"]})
    assert refusal(foreign) == (422, "invalid_input", "quote_invalid")
    ghost = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(await on_the_phone(anna)), json={"body": "x", "quoteOf": "msg_nothing"})
    assert refusal(ghost) == (422, "invalid_input", "quote_invalid")


async def test_edit_keeps_place_and_noop(api: httpx.AsyncClient) -> None:
    anna, _, thread_id = await _pair(api)
    phone = await on_the_phone(anna)
    one = await _said(api, phone, thread_id, "one")
    await _said(api, phone, thread_id, "two")
    before = (await api.get(THREADS, headers=phone)).json()["items"][0]["lastMessageAt"]
    edited = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(phone), json={"body": "one changed"})
    assert edited.status_code == 200, edited.text[:300]
    body = edited.json()
    stored = next(m for m in (await _read(api, phone, thread_id)) if m["id"] == one["id"])
    assert (body["body"], body["createdAt"], body["editedAt"] is not None) == ("one changed", stored["createdAt"], True)
    again = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(phone), json={"body": "one changed"})
    assert again.json()["editedAt"] == body["editedAt"]
    order = [m["body"] for m in await _read(api, phone, thread_id) if m["kind"] == "text"]
    assert order == ["one changed", "two"]
    after = (await api.get(THREADS, headers=phone)).json()["items"][0]["lastMessageAt"]
    assert after == before


async def test_edit_refusals(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "one")
    others = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(await on_the_phone(bob)), json={"body": "hijack"})
    assert refusal(others) == (403, "forbidden", "not_author")
    place = await _said(api, await on_the_phone(anna), thread_id, "", {"location": {"lat": 1.0, "lng": 2.0, "label": "Court"}})
    rich = await api.patch(f"{THREADS}/{thread_id}/messages/{place['id']}", headers=_new(await on_the_phone(anna)), json={"body": "no"})
    assert refusal(rich) == (403, "forbidden", "not_text")
    mentioned = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(await on_the_phone(anna)), json={"body": "hi", "mentions": ["x"]})
    assert refusal(mentioned) == (422, "invalid_input", "mention_invalid")
    missing = await api.patch(f"{THREADS}/{thread_id}/messages/msg_nothing", headers=_new(await on_the_phone(anna)), json={"body": "x"})
    assert missing.status_code == 404


async def test_delete_and_quote_of_deleted(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "vanishing words")
    gone = await api.delete(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(await on_the_phone(anna)))
    assert gone.status_code == 200, gone.text[:300]
    assert (gone.json()["deleted"], gone.json()["body"], gone.json()["quote"], gone.json()["reactions"]) == (True, "Message deleted", None, [])
    assert gone.json()["can"] == {"quote": False, "react": False, "edit": False, "delete": False, "pin": False, "report": False}
    second = await api.delete(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(await on_the_phone(anna)))
    assert (second.status_code, second.json()["deleted"]) == (200, True)
    quoted = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(await on_the_phone(bob)), json={"body": "x", "quoteOf": one["id"]})
    assert refusal(quoted) == (422, "invalid_input", "quote_invalid")
    hits = await api.post(f"{THREADS}/{thread_id}/search", headers=await on_the_phone(bob), json={"q": "vanishing"})
    assert hits.json()["items"] == []
    listed = [m for m in await _read(api, await on_the_phone(bob), thread_id) if m["id"] == one["id"]]
    assert (listed[0]["body"], listed[0]["kind"]) == ("Message deleted", "text")
    assert listed[0]["can"] == {"quote": False, "react": False, "edit": False, "delete": False, "pin": False, "report": False}


async def test_reactions_replace_and_remove(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "nice shot")
    first = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob), json={"emoji": "❤️"})
    assert first.json() == {"messageId": one["id"], "reactions": [{"emoji": "❤️", "count": 1, "mine": True}]}
    await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(anna), json={"emoji": "❤️"})
    same = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob), json={"emoji": "❤️"})
    assert same.json()["reactions"] == [{"emoji": "❤️", "count": 2, "mine": True}]
    both = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob), json={"emoji": "👍"})
    assert both.json()["reactions"] == [{"emoji": "❤️", "count": 1, "mine": False}, {"emoji": "👍", "count": 1, "mine": True}]
    off = await api.delete(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob))
    assert off.json()["reactions"] == [{"emoji": "❤️", "count": 1, "mine": False}]
    bad = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob), json={"emoji": "💥"})
    assert refusal(bad) == (422, "invalid_input", "emoji_invalid")
    shown = [m for m in await _read(api, await on_the_phone(anna), thread_id) if m["id"] == one["id"]]
    assert shown[0]["reactions"] == [{"emoji": "❤️", "count": 1, "mine": True}]


async def test_can_without_composer(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "hello")
    blocked = await api.put(f"{THREADS}/{thread_id}/block", headers=await on_the_phone(bob))
    assert blocked.status_code == 204
    mine = next(m for m in (await _read(api, await on_the_phone(bob), thread_id)) if m["id"] == one["id"])
    assert mine["can"] == {"quote": False, "react": False, "edit": False, "delete": False, "pin": False, "report": True}
    edit = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(await on_the_phone(anna)), json={"body": "x"})
    assert edit.status_code == 403
    react = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=await on_the_phone(bob), json={"emoji": "❤️"})
    assert react.status_code == 403


async def test_host_pins_in_group(api: httpx.AsyncClient) -> None:
    anna = await world.player("Anna Grp")
    bob = await world.player("Bob Grp")
    await _connected(anna, bob)
    out = await groups.new_group(anna, {"requestId": f"req-grp-{uuid4().hex[:8]}", "name": "Crew", "userIds": [bob["userId"]]})
    thread_id = out["threadId"]
    one = await _said(api, await on_the_phone(bob), thread_id, "hello crew")
    host_seen = next(m for m in (await _read(api, await on_the_phone(anna), thread_id)) if m["id"] == one["id"])
    assert (host_seen["can"]["pin"], host_seen["can"]["report"]) == (True, True)
    member_seen = next(m for m in (await _read(api, await on_the_phone(bob), thread_id)) if m["id"] == one["id"])
    assert (member_seen["can"]["pin"], member_seen["can"]["edit"]) == (False, True)
    teacher = await world.coach("Coach Pin")
    await world.lesson(teacher)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [teacher["providerId"]])
    from app.domains.chat.service.threads import offering_thread

    class_id = await offering_thread(db.db, teacher["providerId"], offering["id"])
    await api.get(THREADS, headers=await on_the_phone(teacher))
    said = await _said(api, await on_the_phone(teacher), class_id, "welcome")
    coach_seen = next(m for m in (await _read(api, await on_the_phone(teacher), class_id)) if m["id"] == said["id"])
    assert coach_seen["can"]["pin"] is True


async def test_start_needs_no_connection_but_block_stops_it(api: httpx.AsyncClient) -> None:
    anna = await world.player("Anna Free")
    bob = await world.player("Bob Free")
    phone = await on_the_phone(anna)
    opened = await api.post(THREADS, headers=_new(phone), json={"userId": bob["userId"]})
    assert opened.status_code == 201, opened.text[:300]
    again = await api.post(THREADS, headers=_new(phone), json={"userId": bob["userId"]})
    assert again.json()["threadId"] == opened.json()["threadId"]
    assert (await api.put(f"{THREADS}/{opened.json()['threadId']}/block", headers=await on_the_phone(bob))).status_code == 204
    retry = await api.post(THREADS, headers=_new(await on_the_phone(bob)), json={"userId": anna["userId"]})
    assert retry.status_code == 403


async def test_coach_chat_starts_unconnected(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Free")
    player = await world.player("Player Free")
    opened = await api.post(THREADS, headers=_new(await on_the_phone(player)), json={"providerId": coach["providerId"]})
    assert opened.status_code == 201, opened.text[:300]


async def test_report_keeps_text_at_report_time(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "original words")
    reported = await api.post(
        f"{THREADS}/{thread_id}/report", headers=_new(await on_the_phone(bob)), json={"reason": "spam", "evidenceMessageIds": [one["id"]]}
    )
    assert reported.status_code == 204, reported.text[:300]
    [row] = await db.db.query("SELECT body FROM message_report_evidence WHERE message_id = $1", [one["id"]])
    assert row["body"] == "original words"


async def test_new_group_is_on_top_at_once(api: httpx.AsyncClient) -> None:
    anna = await world.player("Anna Top")
    bob = await world.player("Bob Top")
    await _connected(anna, bob)
    phone = await on_the_phone(anna)
    opened = await api.post(THREADS, headers=_new(phone), json={"userId": bob["userId"]})
    await _said(api, phone, opened.json()["threadId"], "first chat")
    made = await api.post("/v1/threads/groups", headers=_new(phone), json={"name": "Fresh", "userIds": [bob["userId"]]})
    assert made.status_code == 201, made.text[:300]
    items = (await api.get(THREADS, headers=phone)).json()["items"]
    assert items[0]["id"] == made.json()["threadId"]


async def test_search_finds_updates_and_skips_deleted(api: httpx.AsyncClient) -> None:
    anna, _, thread_id = await _pair(api)
    phone = await on_the_phone(anna)
    one = await _said(api, phone, thread_id, "pumpkin rally")
    await db.db.query(
        "INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type,"
        " subject_id) VALUES ($1, $2, $3, 'update', 'waitlist', 'others', $4, 'waitlist:x:1', 'Waitlist', 'booking', 'bkg_x')",
        [f"msg_{uuid4().hex[:16]}", thread_id, "pumpkin waitlist spot", anna["userId"]],
    )
    hits = (await api.post(f"{THREADS}/{thread_id}/search", headers=phone, json={"q": "pumpkin"})).json()["items"]
    assert len(hits) == 2
    await api.delete(f"{THREADS}/{thread_id}/messages/{one['id']}", headers=_new(phone))
    left = (await api.post(f"{THREADS}/{thread_id}/search", headers=phone, json={"q": "pumpkin"})).json()["items"]
    assert len(left) == 1 and left[0]["text"] == "pumpkin waitlist spot"


async def test_web_needs_its_page_for_actions(api: httpx.AsyncClient) -> None:
    anna, _, thread_id = await _pair(api)
    one = await _said(api, await on_the_phone(anna), thread_id, "page check")
    bare = await on_the_website(anna)
    moved = await api.patch(f"{THREADS}/{thread_id}/messages/{one['id']}", headers={**bare, "Idempotency-Key": uuid4().hex}, json={"body": "x"})
    assert refusal(moved) == (401, "unauthorized", "session_changed")
    reacted = await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=bare, json={"emoji": "❤️"})
    assert refusal(reacted) == (401, "unauthorized", "session_changed")
    paged = await on_this_page(anna)
    assert (await api.put(f"{THREADS}/{thread_id}/messages/{one['id']}/reaction", headers=paged, json={"emoji": "❤️"})).status_code == 200


async def test_thread_peer_carries_user_id(api: httpx.AsyncClient) -> None:
    anna, bob, thread_id = await _pair(api)
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=await on_the_phone(anna))
    assert seen.json()["thread"]["peer"]["userId"] == bob["userId"]
