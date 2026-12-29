import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _coach(name: str = "Coach Alex") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _booked(api: httpx.AsyncClient, person: dict, session: str, **body) -> dict:
    return (await help.book(api, person, session, **body))["booking"]


async def _start(api: httpx.AsyncClient, headers, body: dict) -> str:
    done = await api.post("/v1/threads", headers=headers, json=body)
    assert done.status_code == 201, done.text[:300]
    return done.json()["threadId"]


async def _send(api: httpx.AsyncClient, headers, thread_id: str, body: str) -> dict:
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=headers, json={"body": body})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()


async def _read(api: httpx.AsyncClient, headers, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def test_group_thread_reaches_everyone_booked_and_no_outsider(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, capacity=4, priceCents=0, audience="adults")
    session = await help.session_id(lesson["offering"]["id"])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    out = await world.player("Out")
    await _booked(api, maya, session)
    await _booked(api, sam, session)
    tid = await _start(api, coach, {"offeringId": lesson["offering"]["id"]})
    await _send(api, coach, tid, "Court 4 tonight")
    [note] = await _db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'message.new'", [maya["userId"]])
    assert note["kind"] == "message.new"
    listed = (await api.get("/v1/threads", headers=await on_the_phone(sam))).json()
    [row] = [t for t in listed["items"] if t["id"] == tid]
    assert (row["title"], row["unread"], row["lastMessage"]) == ("Clinic", 1, "Court 4 tonight")
    await _send(api, await on_the_phone(sam), tid, "See you there")
    read = await _read(api, await on_the_phone(maya), tid)
    assert [m["body"] for m in read["messages"]] == ["Court 4 tonight", "See you there"]
    assert next(m["senderName"] for m in read["messages"]) == "Coach Alex"
    assert "Sam" not in [m["senderName"] for m in read["messages"]][1]
    marked = await api.put(f"/v1/threads/{tid}/read-position", headers=await on_the_phone(maya), json={"throughMessageId": read["messages"][-1]["id"]})
    assert marked.status_code == 204, marked.text[:300]
    listed2 = (await api.get("/v1/threads", headers=await on_the_phone(maya))).json()
    assert next(t for t in listed2["items"] if t["id"] == tid)["unread"] == 0
    assert refusal(await api.get(f"/v1/threads/{tid}/messages", headers=await on_the_phone(out)))[0:2] == (404, "not_found")


async def test_group_chat_survives_the_coach_cancelling(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, capacity=4, priceCents=0, audience="adults")
    session = await help.session_id(lesson["offering"]["id"])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    lee = await world.player("Lee")
    await _booked(api, maya, session)
    await _booked(api, sam, session)
    gone = await _booked(api, lee, session)
    assert (await api.post(f"/v1/bookings/{gone['id']}/cancel", headers=await on_the_phone(lee), json={})).status_code == 200
    tid = await _start(api, coach, {"offeringId": lesson["offering"]["id"]})
    assert (await api.post(f"/v1/coach/sessions/{session}/cancel", headers=coach, json={"reason": "Rain"})).status_code == 200
    await _send(api, coach, tid, "Same time next week?")
    bodies = [m["body"] for m in (await _read(api, await on_the_phone(maya), tid))["messages"]]
    assert len(bodies) == 2
    assert bodies[0].startswith("Coach cancelled ")
    assert bodies[1] == "Same time next week?"
    lee_read = await api.get(f"/v1/threads/{tid}/messages", headers=await on_the_phone(lee))
    if lee_read.status_code == 200:
        assert [m for m in lee_read.json()["messages"] if m.get("update")] == []
    [note] = await _db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'message.new'", [sam["userId"]])
    assert note["kind"] == "message.new"


async def test_direct_chat_with_a_junior_reaches_only_the_parent(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, capacity=4, priceCents=0, audience="juniors")
    session = await help.session_id(lesson["offering"]["id"])
    dave = await world.player("Dave")
    [leo] = await help.kids(dave, ("Leo",))
    await _booked(api, dave, session, playerIds=[leo["id"]])
    tid = await _start(api, coach, {"playerId": leo["id"]})
    members = await _db.db.query("SELECT user_id FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id", [tid])
    assert [m["user_id"] for m in members] == sorted([teacher["userId"], dave["userId"]])
    await _send(api, coach, tid, "Leo did great today")
    assert (await _read(api, await on_the_phone(dave), tid))["thread"]["title"] == "Coach Alex"
    assert (await _read(api, coach, tid))["thread"]["title"] == "Dave"
    again = await api.post("/v1/threads", headers=await on_the_phone(dave), json={"providerId": teacher["providerId"]})
    assert again.json()["threadId"] == tid


async def test_start_opens_for_strangers_and_only_coaches_open_student_chats(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    stranger = await world.player("Stranger")
    opened = await api.post("/v1/threads", headers=await on_the_phone(stranger), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    sid = await help.player_id(stranger["userId"])
    assert refusal(await api.post("/v1/threads", headers=await on_the_phone(stranger), json={"playerId": sid}))[0:2] == (403, "forbidden")
    assert refusal(await api.post("/v1/threads", headers=coach, json={"playerId": sid}))[0:2] == (404, "not_found")


async def test_removed_student_and_coach_pause_messaging_until_they_book_again(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    first = await world.lesson(teacher, capacity=4, priceCents=0, audience="adults", startTime="09:00")
    first_session = await help.session_id(first["offering"]["id"])
    second = await world.lesson(teacher, capacity=4, priceCents=0, audience="adults", startTime="11:00")
    second_session = await help.session_id(second["offering"]["id"])
    maya = await world.player("Maya Chen")
    booking = await _booked(api, maya, first_session)
    maya_id = await help.player_id(maya["userId"])
    tid = await _start(api, await on_the_phone(maya), {"providerId": teacher["providerId"]})
    await _db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [tid])
    await _send(api, await on_the_phone(maya), tid, "See you Tuesday")
    archived = await api.patch(f"/v1/coach/clients/{maya_id}", headers=coach, json={"status": "archived"})
    assert archived.status_code == 204, archived.text[:300]
    await _send(api, await on_the_phone(maya), tid, "Still on for Tuesday?")
    assert (await api.post(f"/v1/bookings/{booking['id']}/cancel", headers=await on_the_phone(maya), json={})).status_code == 200
    student_reason = "You can message Coach Alex again once you book with them."
    tried = await api.post(f"/v1/threads/{tid}/messages", headers=await on_the_phone(maya), json={"body": "Hello?"})
    assert tried.json()["error"]["message"] == student_reason
    again_denied = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})
    assert again_denied.json()["error"]["message"] == student_reason
    coach_reason = "Maya Chen isn’t on your client list anymore."
    tried_coach = await api.post(f"/v1/threads/{tid}/messages", headers=coach, json={"body": "Hi Maya"})
    assert tried_coach.json()["error"]["message"] == coach_reason
    assert refusal(tried_coach)[0:2] == (403, "forbidden")
    coach_start_denied = await api.post("/v1/threads", headers=coach, json={"playerId": maya_id})
    assert coach_start_denied.json()["error"]["message"] == coach_reason
    assert (await _read(api, await on_the_phone(maya), tid))["thread"]["cantSend"] == student_reason
    await _booked(api, maya, second_session)
    await _send(api, await on_the_phone(maya), tid, "Booked again")
    await _send(api, coach, tid, "Great")
    bodies = [m["body"] for m in (await _read(api, coach, tid))["messages"]]
    assert bodies[:2] == ["See you Tuesday", "Still on for Tuesday?"]
    assert bodies[-2:] == ["Booked again", "Great"]


async def test_coach_sees_the_peer_children_on_a_junior_thread(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, capacity=4, priceCents=0, audience="juniors")
    session = await help.session_id(lesson["offering"]["id"])
    dave = await world.player("Dave")
    [leo] = await help.kids(dave, ("Leo",))
    await _booked(api, dave, session, playerIds=[leo["id"]])
    tid = await _start(api, coach, {"playerId": leo["id"]})
    peer = (await _read(api, coach, tid))["thread"]["peer"]
    assert peer["children"] == [{"id": leo["id"], "name": "Leo", "invitable": False}]
