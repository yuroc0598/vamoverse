import httpx

from app.core import db
from app.domains.chat.service import adult_group as groups
from tests import world
from tests.api.people import on_the_phone


async def _connected(a: dict, b: dict) -> None:
    low, high = sorted([a["userId"], b["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'booking')", [low, high])


async def test_twins_show_username_on_rows_and_members(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Twin")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    first = await world.player("Dave Kim")
    second = await world.player("Dave Kim")
    made = await world.lesson(coach, kind="group", capacity=8, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]])
    await world.booked(first, session["id"])
    await world.booked(second, session["id"])
    phone = await on_the_phone(coach)
    for family in (first, second):
        opened = await api.post("/v1/threads", headers={**phone, "Idempotency-Key": family["userId"]}, json={"userId": family["userId"]})
        assert opened.status_code == 201, opened.text[:200]
        said = await api.post(
            f"/v1/threads/{opened.json()['threadId']}/messages", headers={**phone, "Idempotency-Key": f"m-{family['userId']}"}, json={"body": "hi"}
        )
        assert said.status_code == 201, said.text[:200]
    listed = await api.get("/v1/threads", headers=phone)
    assert listed.status_code == 200, listed.text[:200]
    daves = [t for t in listed.json()["items"] if t["title"] == "Dave Kim"]
    assert len(daves) == 2
    assert [t["showUsername"] for t in daves] == [True, True]
    assert daves[0]["username"] != daves[1]["username"]
    assert sorted(t["secondName"] or "" for t in daves) == sorted(f"@{t['username']}" for t in daves)
    await _connected(first, second)
    crew = await groups.new_group(first, {"requestId": "req-twin-1", "name": "Twins", "userIds": [second["userId"]]})
    seen = await api.get(f"/v1/threads/{crew['threadId']}/members", headers=await on_the_phone(first))
    assert seen.status_code == 200, seen.text[:200]
    assert all("secondName" in m for m in seen.json()["members"])
    from app.domains.chat.service.threads import offering_thread

    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    series_id = await offering_thread(db.db, coach["providerId"], offering["id"])
    shown = await api.get(f"/v1/threads/{series_id}/members", headers=phone)
    assert shown.status_code == 200, shown.text[:200]
    twins = [m for m in shown.json()["members"] if m["label"] == "Dave Kim"]
    assert len(twins) == 2
    assert [m["showUsername"] for m in twins] == [True, True]
    assert [m["secondName"] for m in twins] == [f"@{m['username']}" for m in twins]
    await db.db.query("UPDATE users SET display_name = 'David Kim' WHERE id = $1", [second["userId"]])
    relisted = await api.get("/v1/threads", headers=phone)
    solo = [t for t in relisted.json()["items"] if t["title"] in ("Dave Kim", "David Kim")]
    assert [t["showUsername"] for t in solo] == [False, False]


async def test_last_message_sender_in_groups_only(api: httpx.AsyncClient) -> None:
    from uuid import uuid4

    from app.domains.chat.service.sending import send_message

    anna = await world.player("Anna Sender")
    bob = await world.player("Bob Sender")
    await _connected(anna, bob)
    crew = await groups.new_group(anna, {"requestId": f"req-sender-{uuid4().hex[:8]}", "name": "Senders", "userIds": [bob["userId"]]})
    await send_message(db.db, bob, crew["threadId"], "Can everyone make it?")
    phone = await on_the_phone(anna)
    listed = await api.get("/v1/threads", headers=phone)
    [row] = [t for t in listed.json()["items"] if t["id"] == crew["threadId"]]
    assert (row["lastMessage"], row["lastMessageSender"]) == ("Can everyone make it?", "Bob Sender")
    await send_message(db.db, anna, crew["threadId"], "yes")
    relisted = await api.get("/v1/threads", headers=phone)
    [own] = [t for t in relisted.json()["items"] if t["id"] == crew["threadId"]]
    assert (own["lastMessage"], own["lastMessageSender"]) == ("yes", None)
    coach = await world.coach("Alex Sender")
    opened = await api.post("/v1/threads", headers={**await on_the_phone(coach), "Idempotency-Key": uuid4().hex}, json={"userId": anna["userId"]})
    await send_message(db.db, coach, opened.json()["threadId"], "hello")
    direct = await api.get("/v1/threads", headers=await on_the_phone(anna))
    [one] = [t for t in direct.json()["items"] if t["id"] == opened.json()["threadId"]]
    assert one["lastMessageSender"] is None


async def test_new_message_marks_twins(api: httpx.AsyncClient) -> None:
    await world.player("Sam Twin")
    await world.player("Sam Twin")
    coach = await world.coach("Alex Finder")
    found = await api.post("/v1/threads/search", headers=await on_the_phone(coach), json={"q": "Sam Twin"})
    assert found.status_code == 200, found.text[:200]
    sams = [p for p in found.json()["people"] if p["name"] == "Sam Twin"]
    assert len(sams) >= 2
    assert all(p["showUsername"] for p in sams)
    assert [p["secondName"] for p in sams] == [f"@{p['username']}" for p in sams]
