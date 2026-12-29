from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _clinic(api: httpx.AsyncClient, capacity: int = 1) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach, capacity=capacity)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    coach_phone = await on_the_phone(coach)
    return {"coach": coach, "maya": maya, "sam": sam, "coach_phone": coach_phone, "offering": offering["id"], "session": session["id"]}


async def test_opening_spot_offered_to_next_family_never_blocked(api: httpx.AsyncClient) -> None:
    c = await _clinic(api, capacity=1)
    maya_phone = await on_the_phone(c["maya"])
    first = await api.post("/v1/bookings", headers=_once(maya_phone), json={"sessionId": c["session"]})
    assert first.status_code == 201, first.text[:200]
    sam_phone = await on_the_phone(c["sam"])
    waitlisted = await api.post("/v1/bookings", headers=_once(sam_phone), json={"sessionId": c["session"]})
    assert waitlisted.status_code in (201, 202, 409), waitlisted.text[:200]
    cancelled = await api.post(f"/v1/bookings/{first.json()['booking']['id']}/cancel", headers=_once(maya_phone), json={})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    promo = await db.db.query(
        "SELECT status FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 ORDER BY created_at DESC LIMIT 1", [c["session"], c["sam"]["userId"]]
    )
    assert promo and promo[0]["status"] == "offered"


async def test_user_user_block_locks_thread_both_sides(api: httpx.AsyncClient) -> None:
    abe = await world.player("Abe Lin")
    beth = await world.player("Beth Ray")
    abe_phone = await on_the_phone(abe)
    asked = await api.post("/v1/connection-requests", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(beth)))
    assert accepted.status_code == 201, accepted.text[:200]
    thread = (await api.post("/v1/threads", headers=_once(abe_phone), json={"userId": beth["userId"]})).json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread}/messages", headers=_once(abe_phone), json={"body": "hi"})
    assert sent.status_code == 201, sent.text[:200]
    blocked = await api.put(f"/v1/threads/{thread}/block", headers=abe_phone, json={})
    assert blocked.status_code == 204, blocked.text[:200]
    beth_phone = await on_the_phone(beth)
    for phone in (abe_phone, beth_phone):
        refused = await api.post(f"/v1/threads/{thread}/messages", headers=_once(phone), json={"body": "again"})
        assert refused.status_code in (403, 404, 409), refused.text[:200]
    unblocked = await api.delete(f"/v1/threads/{thread}/block", headers=abe_phone)
    assert unblocked.status_code == 204, unblocked.text[:200]
    again = await api.post(f"/v1/threads/{thread}/messages", headers=_once(abe_phone), json={"body": "back"})
    assert again.status_code == 201, again.text[:200]


async def test_block_keeps_groups_and_unblock_keeps_them(api: httpx.AsyncClient) -> None:
    c = await _clinic(api, capacity=10)
    maya_phone = await on_the_phone(c["maya"])
    booked = await api.post("/v1/bookings", headers=_once(maya_phone), json={"sessionId": c["session"]})
    assert booked.status_code == 201, booked.text[:200]
    group = (await api.post("/v1/threads", headers=_once(c["coach_phone"]), json={"offeringId": c["offering"]})).json()["threadId"]
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    blocked = await api.put(f"/v1/threads/{direct}/block", headers=c["coach_phone"], json={})
    assert blocked.status_code == 204, blocked.text[:200]
    gone = await api.get("/v1/threads", headers=maya_phone)
    assert any(t["id"] == group for t in gone.json()["items"])
    unblocked = await api.delete(f"/v1/threads/{direct}/block", headers=c["coach_phone"])
    assert unblocked.status_code == 204, unblocked.text[:200]
    back = await api.get("/v1/threads", headers=maya_phone)
    assert any(t["id"] == group for t in back.json()["items"])


async def test_junior_group_is_announcements_with_private_reply(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Leo Kim", 2014)
    await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    await world.lesson(coach, title="Juniors", audience="juniors", capacity=14)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(dave)), json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"sessionId": session["id"]})).json()["threadId"]
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(dave))
    assert read.status_code == 200, read.text[:200]
    view = read.json()["thread"]
    assert view["mode"] == "announcement"
    assert view["replyPrivately"]["providerId"] == coach["providerId"]
    refused = await api.post(f"/v1/threads/{thread}/messages", headers=_once(await on_the_phone(dave)), json={"body": "hi"})
    assert refused.status_code in (403, 404, 409), refused.text[:200]
    mode = await api.put(f"/v1/threads/{thread}/mode", headers=await on_the_phone(coach), json={"mode": "chat"})
    assert mode.json() == {"mode": "chat"}


async def test_semi_private_gets_group_and_direct(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    await world.lesson(coach, title="Semi", kind="semi_private", audience="juniors", capacity=4)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    dave = await world.player("Dave Chen")
    kids = [await world.junior(dave, name, 2014) for name in ("Mia Chen", "Leo Chen")]
    for kid in kids:
        await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    booked = await api.post(
        "/v1/bookings",
        headers=_once(await on_the_phone(dave)),
        json={"sessionId": session["id"], "playerIds": [k["id"] for k in kids]},
    )
    assert booked.status_code == 201, booked.text[:200]
    listed = await api.get("/v1/threads", headers=await on_the_phone(dave))
    assert listed.status_code == 200, listed.text[:200]
    kinds = [(t["kind"], t["title"], t["mode"]) for t in listed.json()["items"]]
    assert kinds == [("direct", "Alex Rivera", None), ("offering", "Semi", "announcement")]
