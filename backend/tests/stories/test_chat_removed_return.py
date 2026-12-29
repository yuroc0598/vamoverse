from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _series(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    dana = await world.player("Dana Cruz")
    await world.lesson(coach, capacity=4)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    bookings = {}
    for who in (maya, sam, dana):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
        bookings[who["userId"]] = booked.json()["booking"]["id"]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {
        "coach": coach,
        "maya": maya,
        "sam": sam,
        "dana": dana,
        "coach_phone": coach_phone,
        "thread": thread,
        "session": session["id"],
        "bookings": bookings,
    }


async def test_removed_student_dropped_unless_still_booked(api: httpx.AsyncClient) -> None:
    w = await _series(api)
    dana_direct = (await api.post("/v1/threads", headers=_once(await on_the_phone(w["dana"])), json={"providerId": w["coach"]["providerId"]})).json()[
        "threadId"
    ]
    blocked = await api.put(f"/v1/threads/{dana_direct}/block", headers=w["coach_phone"], json={})
    assert blocked.status_code == 204, blocked.text[:200]
    refused = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["dana"])), json={"body": "hi all"})
    assert refusal(refused)[0] in (403, 404), refused.text[:200]
    await db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [w["coach"]["providerId"], w["sam"]["playerId"]])
    still = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["sam"])), json={"body": "Still coming"})
    assert still.status_code == 201, still.text[:200]
    cancelled = await api.post(f"/v1/bookings/{w['bookings'][w['sam']['userId']]}/cancel", headers=_once(await on_the_phone(w["sam"])), json={})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    gone = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(await on_the_phone(w["sam"])), json={"body": "Can I come?"})
    assert refusal(gone)[0] in (403, 404), gone.text[:200]


async def test_returning_member_gets_old_name_back(api: httpx.AsyncClient) -> None:
    w = await _series(api)
    sam_phone = await on_the_phone(w["sam"])
    sent = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(sam_phone), json={"body": "Hi"})
    assert sent.status_code == 201, sent.text[:200]
    maya_phone = await on_the_phone(w["maya"])
    read = await api.get(f"/v1/threads/{w['thread']}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]
    before = next(m for m in read.json()["messages"] if m.get("body") == "Hi")["senderName"]
    assert before != "Sam Okafor"
    await db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [w["coach"]["providerId"], w["sam"]["playerId"]])
    cancelled = await api.post(f"/v1/bookings/{w['bookings'][w['sam']['userId']]}/cancel", headers=_once(sam_phone), json={})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    rebooked = await api.post("/v1/bookings", headers=_once(sam_phone), json={"sessionId": w["session"]})
    assert rebooked.status_code == 201, rebooked.text[:200]
    sent2 = await api.post(f"/v1/threads/{w['thread']}/messages", headers=_once(sam_phone), json={"body": "Back"})
    assert sent2.status_code == 201, sent2.text[:200]
    read2 = await api.get(f"/v1/threads/{w['thread']}/messages", headers=maya_phone)
    assert read2.status_code == 200, read2.text[:200]
    after = next(m for m in read2.json()["messages"] if m.get("body") == "Back")["senderName"]
    assert after == before


async def test_direct_survives_leave_and_rejoins_same_thread(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    coach_phone = await on_the_phone(coach)
    maya_phone = await on_the_phone(maya)
    [code_row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_once(maya_phone), json={"code": code_row["code"], "playerId": maya["playerId"]})
    assert joined.status_code in (200, 201), joined.text[:200]
    first = await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})
    assert first.status_code == 201, first.text[:200]
    thread_id = first.json()["threadId"]
    left = await api.delete(f"/v1/me/coaches/{coach['providerId']}", headers=maya_phone)
    assert left.status_code in (200, 201, 204), left.text[:200]
    await db.db.query("UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1", [thread_id])
    rejoined = await api.post("/v1/me/coaches", headers=_once(maya_phone), json={"code": code_row["code"], "playerId": maya["playerId"]})
    assert rejoined.status_code in (200, 201), rejoined.text[:200]
    second = await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})
    assert second.status_code == 201, second.text[:200]
    assert second.json()["threadId"] == thread_id
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(maya_phone), json={"body": "Back again"})
    assert sent.status_code == 201, sent.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=coach_phone)
    assert read.status_code == 200, read.text[:200]
    assert "Back again" in [m.get("body") for m in read.json()["messages"]]


async def test_invite_link_join_creates_direct_with_welcome(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    dave = await world.player("Dave Chen")
    mia = await world.junior(dave, "Mia Chen", 2014)
    leo = await world.junior(dave, "Leo Chen", 2015)
    [code_row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    dave_phone = await on_the_phone(dave)
    for kid in (mia, leo):
        joined = await api.post("/v1/me/coaches", headers=_once(dave_phone), json={"code": code_row["code"], "playerId": kid["id"]})
        assert joined.status_code in (200, 201), joined.text[:200]
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert listed.status_code == 200, listed.text[:200]
    thread = next(t for t in listed.json()["items"] if t["kind"] == "direct" and t["title"] == "Dave Chen")
    read = await api.get(f"/v1/threads/{thread['id']}/messages", headers=await on_the_phone(coach))
    assert read.status_code == 200, read.text[:200]
    assert [m.get("body") for m in read.json()["messages"] if m.get("kind", "text") in ("text", "system")] == ["Dave joined through Alex’s link"]
