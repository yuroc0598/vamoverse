from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_open_read_answer_and_mark(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    asked = await api.post("/v1/connection-requests", headers=_new(await on_the_phone(player)), json={"userId": coach["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    assert accepted.status_code == 201, accepted.text[:200]
    phone = await on_the_phone(player)
    opened = await api.post(THREADS, headers=_new(phone), json={"providerId": coach["providerId"]})
    assert (opened.status_code, opened.json()["threadId"][:4]) == (201, "cnv_")
    thread_id = opened.json()["threadId"]
    said = await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "See you Saturday"})
    assert (said.status_code, said.json()["body"], said.json()["mine"]) == (201, "See you Saturday", True)
    seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=phone)
    body = seen.json()
    ours = [message for message in body["messages"] if message["kind"] == "text"]
    assert (seen.status_code, len(ours), ours[-1]["body"], body["nextCursor"]) == (200, 1, "See you Saturday", None)
    assert set(body) == {"thread", "messages", "chatBoundary", "nextCursor"}
    assert body["chatBoundary"] is None
    marked = await api.put(f"{THREADS}/{thread_id}/read-position", headers=phone, json={"throughMessageId": ours[-1]["id"]})
    assert marked.status_code == 204
    listed = (await api.get(THREADS, headers=phone)).json()
    assert (listed["items"][0]["id"], listed["items"][0]["unread"], listed["nextCursor"]) == (thread_id, 0, None)


async def test_messages_of_one_moment_are_not_lost_between_pages(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    asked = await api.post("/v1/connection-requests", headers=_new(await on_the_phone(player)), json={"userId": coach["userId"]})
    await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    phone = await on_the_phone(player)
    thread_id = (await api.post(THREADS, headers=_new(phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    for body in ("one", "two", "three"):
        assert (await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": body})).status_code == 201
    await db.db.query("UPDATE messages SET created_at = '2026-12-01 10:00:00.123456Z' WHERE conversation_id = $1", [thread_id])
    read: list[str] = []
    cursor: str | None = None
    for _ in range(10):
        page = (await api.get(f"{THREADS}/{thread_id}/messages", headers=phone, params={"limit": 1, **({"cursor": cursor} if cursor else {})})).json()
        read += [message["body"] for message in page["messages"] if message["kind"] == "text"]
        cursor = page["nextCursor"]
        if cursor is None:
            break
    assert sorted(read) == ["one", "three", "two"]


async def test_start_and_send_refusals(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player())
    assert (await api.post(THREADS, headers=_new(phone), json={})).status_code == 422
    missing = await api.post(THREADS, headers=_new(phone), json={"userId": "usr_nobody"})
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")
    empty = await api.post(f"{THREADS}/cnv_nothing/messages", headers=_new(phone), json={"body": "  "})
    assert refusal(empty) == (422, "invalid_input", None)
    assert empty.json()["error"]["message"] == "Write a message, or share a location or a contact."


async def test_search_threads_and_messages(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    asked = await api.post("/v1/connection-requests", headers=_new(await on_the_phone(player)), json={"userId": coach["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    assert accepted.status_code == 201, accepted.text[:200]
    phone = await on_the_phone(player)
    thread_id = (await api.post(THREADS, headers=_new(phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    await api.post(f"{THREADS}/{thread_id}/messages", headers=_new(phone), json={"body": "Saturday clinic plans"})
    found = await api.post(f"{THREADS}/search", headers=phone, json={"q": coach["displayName"].split()[0]})
    body = found.json()
    assert (found.status_code, body["nextCursor"]) == (200, None)
    assert {thread["id"] for thread in body["threads"]} >= {thread_id}
    assert (await api.post(f"{THREADS}/search", headers=phone, json={"q": ""})).status_code == 422
    hits = await api.post(f"{THREADS}/{thread_id}/search", headers=phone, json={"q": "clinic"})
    items = hits.json()["items"]
    assert (hits.status_code, len(items), items[0]["text"]) == (200, 1, "Saturday clinic plans")
    assert hits.json()["next"] is None
    window = await api.get(f"{THREADS}/{thread_id}/search-hits/{items[0]['messageId']}", headers=phone)
    assert (window.status_code, window.json()["anchorId"]) == (200, items[0]["messageId"])
    assert window.json()["hasOlder"] is False


async def test_dates_events_locations_and_day_visibility(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player()
    asked = await api.post("/v1/connection-requests", headers=_new(await on_the_phone(player)), json={"userId": coach["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_new(await on_the_phone(coach)))
    assert accepted.status_code == 201, accepted.text[:200]
    phone = await on_the_phone(player)
    thread_id = (await api.post(THREADS, headers=_new(phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    assert (await api.get(f"{THREADS}/{thread_id}/dates", headers=phone)).json() == {"dates": []}
    assert (await api.get(f"{THREADS}/{thread_id}/locations", headers=phone)).json() == {"locations": []}
    events = (await api.get(f"{THREADS}/{thread_id}/events", headers=phone)).json()
    assert set(events) == {"todayCount", "labels", "recap"}
    hidden = await api.put(f"{THREADS}/{thread_id}/hidden-dates/2030-01-01", headers=phone)
    assert hidden.status_code == 204
    assert (await api.put(f"{THREADS}/{thread_id}/hidden-dates/not-a-date", headers=phone)).status_code == 400
    restored = await api.delete(f"{THREADS}/{thread_id}/hidden-dates/2030-01-01", headers=phone)
    assert restored.status_code == 204


async def test_move_card_in_chat_shows_each_family_only_its_own(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.moves import post_change

    teacher = await world.coach("Alex Scope")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Scope")
    amy = await world.player("Amy Scope")
    noah = await world.junior(dave, "Noah Scope", 2015)
    leo = await world.junior(dave, "Leo Scope", 2017)
    max = await world.junior(amy, "Max Scope", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"], max["id"]]])
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight", priceCents=2500, methods=["cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await world.booked(dave, srow["id"], playerIds=[noah["id"], leo["id"]])
    await world.booked(amy, srow["id"], playerIds=[max["id"]])
    [row] = await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ('chg_scope_chat', 'class', 'coach', $1, $2, now() + interval '1 day') RETURNING id",
        [teacher["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_scope_chat', $1, $2, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '3 days', now() + interval '3 days 1 hour')",
        [row["id"], srow["id"]],
    )
    for kid, parent in ((noah, dave), (leo, dave), (max, amy)):
        await db.db.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [row["id"], kid["id"], parent["userId"]])
    out = await post_change(db.db, row["id"])
    assert len(out["chats"]) == 3, out

    async def _card(reader: dict, thread_id: str) -> dict:
        seen = await api.get(f"{THREADS}/{thread_id}/messages", headers=await on_the_phone(reader))
        assert seen.status_code == 200, seen.text[:300]
        cards = [m["update"]["change"] for m in seen.json()["messages"] if (m.get("update") or {}).get("change")]
        assert len(cards) == 1, seen.text[:500]
        return cards[0]

    threads = out["chats"]
    kinds = {t["id"]: t["kind"] for t in await db.db.query("SELECT id, kind FROM conversations WHERE id = ANY($1)", [threads])}
    series_id = next(t for t in threads if kinds[t] != "direct")
    privates = [t for t in threads if kinds[t] == "direct"]
    assert len(privates) == 2
    scoped = [await _card(teacher, t) for t in privates]
    kids = sorted(p["name"] for c in scoped for p in c["players"])
    assert kids == ["Leo Scope", "Max Scope", "Noah Scope"], kids
    assert sorted(len(c["players"]) for c in scoped) == [1, 2]
    amy_card = await _card(amy, series_id)
    assert [p["name"] for p in amy_card["players"]] == ["Max Scope"], amy_card["players"]
    assert "Noah Scope" not in str(amy_card) and "Leo Scope" not in str(amy_card)
    coach_class = await _card(teacher, series_id)
    assert len(coach_class["players"]) == 3
