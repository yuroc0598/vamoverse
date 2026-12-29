from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.message_details import unread_count
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _clinic(api: httpx.AsyncClient, capacity: int = 10) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach, capacity=capacity)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "coach_phone": coach_phone, "thread": thread}


async def test_announce_posts_pins_and_notifies_unmuted(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    maya_phone = await on_the_phone(c["maya"])
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "Practice at 6"})
    assert said.status_code == 201, said.text[:200]
    read = await api.get(f"/v1/threads/{c['thread']}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]
    bodies = [m.get("body") for m in read.json()["messages"]]
    assert "Practice at 6" in bodies
    pins = await api.get(f"/v1/threads/{c['thread']}/records", headers=maya_phone, params={"which": "pins"})
    assert pins.status_code == 200, pins.text[:200]
    assert any("Practice at 6" in str(p) for p in pins.json()["items"])
    [row] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'message.broadcast'", [c["maya"]["userId"]])
    assert row["n"] == 1


async def test_announce_refuses_member_outsider_and_empty(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    maya_phone = await on_the_phone(c["maya"])
    assert refusal(await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(maya_phone), json={"body": "Hi"}))[0] == 403
    stranger = await world.player("Rae Outsider")
    stranger_phone = await on_the_phone(stranger)
    assert refusal(await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(stranger_phone), json={"body": "Hi"}))[0] in (
        403,
        404,
    )
    before = await db.db.query("SELECT count(*) AS n FROM messages")
    empty = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "   "})
    assert empty.status_code == 422, empty.text[:200]
    assert await db.db.query("SELECT count(*) AS n FROM messages") == before


async def test_pin_unpin_newest_first_no_duplicates(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    one = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "First"})
    two = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Second"})
    first_id, second_id = one.json()["id"], two.json()["id"]
    pin1 = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": first_id})
    assert pin1.status_code in (200, 201), pin1.text[:200]
    pin2 = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": second_id})
    assert pin2.status_code in (200, 201), pin2.text[:200]
    pins = (await api.get(f"/v1/threads/{c['thread']}/records", headers=c["coach_phone"], params={"which": "pins"})).json()["items"]
    assert [p["text"] for p in pins][:2] == ["Second", "First"]
    assert [p["jump"]["messageId"] for p in pins][:2] == [second_id, first_id]
    dup = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": second_id})
    assert dup.status_code in (200, 201)
    pins2 = (await api.get(f"/v1/threads/{c['thread']}/records", headers=c["coach_phone"], params={"which": "pins"})).json()["items"]
    assert len(pins2) == len(pins)
    pin_id = pins2[0].get("pinId", pins2[0].get("id"))
    unpinned = await api.delete(f"/v1/threads/{c['thread']}/pinned-messages/{pin_id}", headers=c["coach_phone"])
    assert unpinned.status_code == 200, unpinned.text[:200]
    assert unpinned.json()["unchanged"] is False
    pins3 = (await api.get(f"/v1/threads/{c['thread']}/records", headers=c["coach_phone"], params={"which": "pins"})).json()["items"]
    assert len(pins3) == len(pins) - 1


async def test_the_chat_itself_shows_its_pins_oldest_first(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    said = [
        (await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": body})).json()["id"]
        for body in ("First", "Second")
    ]
    for message in said:
        pinned = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": message})
        assert pinned.status_code == 200, pinned.text[:200]
    read = await api.get(f"/v1/threads/{c['thread']}/messages", headers=c["coach_phone"])
    assert [pin["messageId"] for pin in read.json()["thread"]["pins"]] == said


async def test_ended_group_refuses_announce_and_pin(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '40 days', ends_at = now() - interval '40 days' + interval '1 hour'")
    refused = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "Late"})
    assert refused.status_code in (403, 404, 409, 410), refused.text[:200]
    maya_phone = await on_the_phone(c["maya"])
    read = await api.get(f"/v1/threads/{c['thread']}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]


async def test_announcement_counts_badge_for_unmuted_only(api: httpx.AsyncClient) -> None:

    c = await _clinic(api)
    sam_phone = await on_the_phone(c["sam"])
    assert (await api.put(f"/v1/threads/{c['thread']}/muted", headers=sam_phone, json={"muted": True})).status_code == 200
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "Practice at 6"})
    assert said.status_code == 201, said.text[:200]
    rows = (await api.get("/v1/threads", headers=await on_the_phone(c["maya"]))).json()["items"]
    assert next(t for t in rows if t["id"] == c["thread"])["unread"] == 1
    assert await unread_count(db.db, c["maya"]["userId"]) == 2
    assert await unread_count(db.db, c["sam"]["userId"]) == 1


async def test_announce_push_only_no_email_or_sms(api: httpx.AsyncClient) -> None:

    c = await _clinic(api)
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "Practice at 6"})
    assert said.status_code == 201, said.text[:200]
    for who in (c["maya"], c["sam"]):
        push = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'message.broadcast'", [who["userId"]])
        assert push[0]["n"] == 1
        mail = await db.db.query(
            "SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = ANY($2)",
            [who["userId"], ["email", "sms", "message.email", "message.sms"]],
        )
        assert mail[0]["n"] == 0
    assert await unread_count(db.db, c["maya"]["userId"]) == 2


async def test_pin_unpin_change_nobody_counts(api: httpx.AsyncClient) -> None:

    c = await _clinic(api)
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Pinnable"})
    assert sent.status_code == 201, sent.text[:200]
    before = await unread_count(db.db, c["maya"]["userId"])
    pin = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": sent.json()["id"]})
    assert pin.status_code in (200, 201), pin.text[:200]
    assert await unread_count(db.db, c["maya"]["userId"]) == before
    pin_id = pin.json()["pinId"]
    unpinned = await api.delete(f"/v1/threads/{c['thread']}/pinned-messages/{pin_id}", headers=c["coach_phone"])
    assert unpinned.status_code == 200, unpinned.text[:200]
    assert await unread_count(db.db, c["maya"]["userId"]) == before
